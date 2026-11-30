import { createRealtime, rawSql } from "@neon/realtime/server";

let realtime;

function getRealtime() {
  if (!process.env.NEON_REALTIME_SECRET) {
    throw new Error("NEON_REALTIME_SECRET n'est pas configurée sur le serveur.");
  }
  if (!realtime) {
    realtime = createRealtime({
      secret: process.env.NEON_REALTIME_SECRET,
      db: "neondb",
    });
  }
  return realtime;
}

/**
 * Sealed change feed. The browser receives only entity identifiers and hashes,
 * never private order, payment, address or customer data.
 * Access is baked into the SQL using the verified user id.
 */
export function sealLiveSyncQuery(userId = null) {
  const query = rawSql(
    `SELECT 'products'::text AS entity, p.id::text AS entity_id, md5(to_jsonb(p)::text) AS revision
       FROM public.products p
       WHERE p.deleted_at IS NULL
         AND (p.is_active = true OR (
           $1::uuid IS NOT NULL AND (
             EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
             OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
           )
         ))
     UNION ALL
     SELECT 'categories', c.slug, md5(to_jsonb(c)::text)
       FROM public.categories c
       WHERE c.is_active = true OR ($1::uuid IS NOT NULL AND (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true) OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)))
     UNION ALL
     SELECT 'product_images', pi.id::text, md5(to_jsonb(pi)::text)
       FROM public.product_images pi
       JOIN public.products p ON p.id=pi.product_id
       WHERE p.deleted_at IS NULL AND (p.is_active=true OR ($1::uuid IS NOT NULL AND (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true) OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true))))
     UNION ALL
     SELECT 'storefront_cover', s.key, md5(s.value::text || s.updated_at::text)
       FROM public.store_settings s
       WHERE s.key='hero_cover_url'
     UNION ALL
     SELECT 'orders', o.id::text, md5(to_jsonb(o)::text)
       FROM public.orders o
       WHERE $1::uuid IS NOT NULL AND (
         o.customer_id=$1
         OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
         OR EXISTS (SELECT 1 FROM public.deliveries d WHERE d.order_id=o.id AND d.courier_id=$1)
       )
     UNION ALL
     SELECT 'order_items', oi.id::text, md5(to_jsonb(oi)::text)
       FROM public.order_items oi
       JOIN public.orders o ON o.id=oi.order_id
       WHERE $1::uuid IS NOT NULL AND (
         o.customer_id=$1
         OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
         OR EXISTS (SELECT 1 FROM public.deliveries d WHERE d.order_id=o.id AND d.courier_id=$1)
       )
     UNION ALL
     SELECT 'order_history', h.id::text, md5(to_jsonb(h)::text)
       FROM public.order_status_history h
       JOIN public.orders o ON o.id=h.order_id
       WHERE $1::uuid IS NOT NULL AND (
         o.customer_id=$1
         OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
         OR EXISTS (SELECT 1 FROM public.deliveries d WHERE d.order_id=o.id AND d.courier_id=$1)
       )
     UNION ALL
     SELECT 'payments', p.id::text, md5(to_jsonb(p)::text)
       FROM public.payments p
       JOIN public.orders o ON o.id=p.order_id
       WHERE $1::uuid IS NOT NULL AND (
         o.customer_id=$1
         OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
       )
     UNION ALL
     SELECT 'payment_refunds', r.id::text, md5(to_jsonb(r)::text)
       FROM public.payment_refunds r
       JOIN public.orders o ON o.id=r.order_id
       WHERE $1::uuid IS NOT NULL AND (
         o.customer_id=$1
         OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
       )
     UNION ALL
     SELECT 'deliveries', d.id::text, md5(to_jsonb(d)::text)
       FROM public.deliveries d
       WHERE $1::uuid IS NOT NULL AND (
         d.courier_id=$1
         OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
       )
     UNION ALL
     SELECT 'delivery_events', e.id::text, md5(to_jsonb(e)::text)
       FROM public.delivery_events e
       JOIN public.deliveries d ON d.id=e.delivery_id
       WHERE $1::uuid IS NOT NULL AND (
         d.courier_id=$1
         OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
       )
     UNION ALL
     SELECT 'notifications', n.id::text, md5(to_jsonb(n)::text)
       FROM public.notifications n
       WHERE $1::uuid IS NOT NULL AND n.user_id=$1
     UNION ALL
     SELECT 'cart_items', ci.id::text, md5(to_jsonb(ci)::text)
       FROM public.cart_items ci
       JOIN public.carts c ON c.id=ci.cart_id
       WHERE $1::uuid IS NOT NULL AND c.user_id=$1
     UNION ALL
     SELECT 'carts', c.id::text, md5(to_jsonb(c)::text)
       FROM public.carts c
       WHERE $1::uuid IS NOT NULL AND c.user_id=$1
     UNION ALL
     SELECT 'addresses', a.id::text, md5(to_jsonb(a)::text)
       FROM public.addresses a
       WHERE $1::uuid IS NOT NULL AND a.user_id=$1
     UNION ALL
     SELECT 'customer_profile', cp.user_id::text, md5(to_jsonb(cp)::text)
       FROM public.customer_profiles cp
       WHERE $1::uuid IS NOT NULL AND cp.user_id=$1
     UNION ALL
     SELECT 'customer_preferences', np.user_id::text, md5(to_jsonb(np)::text)
       FROM public.notification_preferences np
       WHERE $1::uuid IS NOT NULL AND np.user_id=$1
     UNION ALL
     SELECT 'staff_membership', sm.user_id::text, md5(to_jsonb(sm)::text)
       FROM public.staff_members sm
       WHERE $1::uuid IS NOT NULL AND (sm.user_id=$1 OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true))
     UNION ALL
     SELECT 'courier_profiles', cp.user_id::text, md5(to_jsonb(cp)::text)
       FROM public.courier_profiles cp
       WHERE $1::uuid IS NOT NULL AND (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true) OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true))
     UNION ALL
     SELECT 'user_role', ur.role, md5(to_jsonb(ur)::text)
       FROM public.user_roles ur
       WHERE $1::uuid IS NOT NULL AND ur.user_id=$1
     UNION ALL
     SELECT 'stock_movements', m.id::text, md5(to_jsonb(m)::text)
       FROM public.stock_movements m
       WHERE $1::uuid IS NOT NULL AND (
         EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
       )
     UNION ALL
     SELECT 'delivery_zones', z.id::text, md5(to_jsonb(z)::text)
       FROM public.delivery_zones z
       WHERE z.is_active=true OR ($1::uuid IS NOT NULL AND (
         EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=$1 AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.user_id=$1 AND sm.is_active=true)
       ))
     ORDER BY entity, entity_id`,
    [userId],
  );
  return getRealtime().seal({ query });
}

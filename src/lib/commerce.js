import { createServerFn } from "@tanstack/react-start";
import { mapWithConcurrency } from "./resilient-load";
import { MAX_GPS_ACCURACY_METERS } from "./geolocation";
async function getDb() { return (await import("./db.server")).getDb(); }
async function ensureCustomer(token) { return (await import("./auth.server")).ensureCustomer(token); }
async function requireRole(token, roles) { return (await import("./auth.server")).requireRole(token, roles); }
async function requireUser(token) { return (await import("./auth.server")).requireUser(token); }

const fail = (message, status = 400) => {
  const error = new Error(message);
  error.status = status;
  throw error;
};
const clean = (value, max = 500) => String(value ?? "").trim().slice(0, max);
function safeHttpsImageMetadata(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString().slice(0, 2000);
  } catch {
    return null;
  }
}

function readStorefrontAnnouncements(value) {
  const source = Array.isArray(value?.items)
    ? value.items
    : Array.isArray(value)
      ? value
      : value?.text || value?.flyerUrl
        ? [value]
        : [];
  const endpoint = process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/, "");
  const allowedPrefix = endpoint ? `${endpoint}/product-images/site/announcements/` : "";

  return source.slice(0, 12).map((item, index) => {
    const text = clean(item?.text, 700);
    const flyerUrl = clean(item?.flyerUrl, 2000);
    const validFlyerUrl = Boolean(
      allowedPrefix &&
      flyerUrl.startsWith(allowedPrefix) &&
      /\.(gif|png|jpe?g|webp)$/i.test(flyerUrl),
    );
    return {
      id: clean(item?.id, 80) || `announcement-${index + 1}`,
      text,
      flyerUrl: validFlyerUrl ? flyerUrl : "",
      isActive: item?.isActive === true,
      updatedAt: clean(item?.updatedAt, 40),
    };
  }).filter((item) => item.text || item.flyerUrl || item.isActive);
}

function readLiveLocation(value) {
  const latitude = Number(value?.latitude);
  const longitude = Number(value?.longitude);
  if (value?.latitude == null || value?.longitude == null ||
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    fail("Une position GPS valide est nécessaire pour démarrer la livraison.");
  }
  const optional = (field, min, max) => {
    if (value?.[field] == null) return null;
    const number = Number(value[field]);
    if (!Number.isFinite(number) || number < min || (max != null && number > max)) {
      fail("Les données GPS reçues ne sont pas valides.");
    }
    return number;
  };
  const accuracy = optional("accuracy", 0);
  if (accuracy !== null && accuracy > MAX_GPS_ACCURACY_METERS) {
    fail("La position GPS est trop approximative. Une précision de 1 km ou moins est nécessaire.");
  }
  return {
    latitude,
    longitude,
    accuracy,
    heading: optional("heading", 0, 360),
    speed: optional("speed", 0),
  };
}

async function appendDeliveryRoutePoint(client, { deliveryId, courierId, position, force = false }) {
  const previous = await client.query(
    "select record_hash,recorded_at from public.delivery_route_points where delivery_id=$1 order by id desc limit 1",
    [deliveryId],
  );
  if (!force && previous.rowCount &&
      Date.now() - new Date(previous.rows[0].recorded_at).getTime() < 10000) {
    return false;
  }
  const clock = await client.query("select clock_timestamp() recorded_at");
  const recordedAt = clock.rows[0].recorded_at;
  const previousHash = previous.rows[0]?.record_hash || null;
  const canonical = JSON.stringify({
    deliveryId,
    courierId,
    recordedAt: new Date(recordedAt).toISOString(),
    latitude: position.latitude,
    longitude: position.longitude,
    accuracy: position.accuracy,
    heading: position.heading,
    speed: position.speed,
  });
  const { createHash } = await import("node:crypto");
  const recordHash = createHash("sha256")
    .update((previousHash || "LAMA-MARKET-ROUTE-V1") + "\n" + canonical)
    .digest("hex");
  await client.query(
    `insert into public.delivery_route_points
       (delivery_id,courier_id,latitude,longitude,accuracy_m,heading_deg,speed_mps,recorded_at,previous_hash,record_hash)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      deliveryId,courierId,position.latitude,position.longitude,
      position.accuracy,position.heading,position.speed,recordedAt,previousHash,recordHash,
    ],
  );
  return true;
}

export const getLiveSyncQuery = createServerFn({ method: "POST" })
  .validator((data) => data)
  .handler(async ({ data }) => {
    const user = data?.token ? await requireUser(data.token) : null;
    const realtime = await import("./realtime.server");
    return realtime.sealLiveSyncQuery(user?.id || null);
  });

export const getCatalog = createServerFn({ method: "GET" }).handler(async () => {
  const db = await getDb();
  const [products, categories] = await Promise.all([
    db.query(`select p.id,p.name,p.description,p.category,c.name category_name,
      case when p.old_price is not null and p.discount_ends_at is not null and p.discount_ends_at<=now() then p.old_price else p.price end price,
      case when p.discount_ends_at is not null and p.discount_ends_at<=now() then null else p.old_price end old_price,
      p.discount_ends_at,p.stock,p.badge,p.rating,p.reviews,p.image_url,p.is_active,p.sort_order,p.sku,p.slug,p.is_featured,
      coalesce((select json_agg(json_build_object('id',pi.id,'storage_key',pi.storage_key,'altText',p.name,'isPrimary',pi.is_primary,'sortOrder',pi.sort_order) order by pi.is_primary desc,pi.sort_order,pi.created_at) from public.product_images pi where pi.product_id=p.id),'[]'::json) images
      from public.products p left join public.categories c on c.slug=p.category where p.is_active=true and p.deleted_at is null order by p.is_featured desc,p.sort_order asc,p.name asc`),
    db.query("select slug,name from public.categories where is_active=true order by sort_order"),
  ]);
  const endpoint = process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/, "");
  const imageBase = endpoint ? `${endpoint}/product-images/` : "";
  const rows = products.rows.map((product) => ({
    ...product,
    images: (product.images || []).map((image) => ({
      ...image,
      url: image.url || (imageBase && image.storage_key ? imageBase + image.storage_key : null),
    })),
    image_url: product.image_url || ((product.images || []).find((image) => image.isPrimary)?.storage_key && imageBase
      ? imageBase + (product.images || []).find((image) => image.isPrimary).storage_key
      : null),
  }));
  return { products: rows, categories: categories.rows };
});

export const getMyProfile = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  const user = await ensureCustomer(data.token);
  const db = await getDb();
  const result = await db.query("select cp.phone,cp.preferred_name,u.name,u.email,u.image from public.customer_profiles cp join neon_auth.\"user\" u on u.id=cp.user_id where cp.user_id=$1", [user.id]);
  return { user, profile: result.rows[0] ?? null };
});
 
export const getProfilePhotoUploadUrl = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const user = await requireUser(data.token);
  const storage = await import("./storage.server");
  return storage.createProfilePhotoUpload({ userId: user.id, contentType: data.contentType, size: Number(data.size) });
});

export const updateMyProfile = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const user = await ensureCustomer(data.token);
  const db = await getDb();
  const phone = clean(data.phone, 40);
  const preferredName = clean(data.preferredName, 120);
  await db.query("update public.customer_profiles set phone=$2,preferred_name=$3,updated_at=now() where user_id=$1", [user.id, phone || null, preferredName || null]);
  if (Object.prototype.hasOwnProperty.call(data, "avatarUrl")) {
    const avatarUrl = clean(data.avatarUrl, 2000);
    if (avatarUrl) {
      const endpoint = process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/, "");
      const expectedPrefix = endpoint ? endpoint + "/product-images/profiles/" + user.id + "/" : "";
      if (!expectedPrefix || !avatarUrl.startsWith(expectedPrefix) || !/\.(jpg|jpeg|png|webp)$/i.test(avatarUrl)) {
        fail("La photo de profil doit provenir du stockage sécurisé de votre compte.");
      }
    }
    await db.query('update neon_auth."user" set image=$2,"updatedAt"=now() where id=$1', [user.id, avatarUrl || null]);
  }
  return { ok: true };
});

export const getMyCart = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  const user = await ensureCustomer(data.token);
  const db = await getDb();
  const result = await db.query(
    "select ci.id,ci.product_id,ci.quantity,p.name,case when p.old_price is not null and p.discount_ends_at is not null and p.discount_ends_at<=now() then p.old_price else p.price end price,p.old_price,p.discount_ends_at,p.stock,p.image_url,p.is_active from public.carts c join public.cart_items ci on ci.cart_id=c.id join public.products p on p.id=ci.product_id where c.user_id=$1 and c.status='active' order by ci.created_at",
    [user.id],
  );
  return result.rows;
});

export const addCartItem = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const user = await ensureCustomer(data.token);
  const quantity = Math.max(1, Math.min(99, Number(data.quantity) || 1));
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const product = await client.query("select id,stock from public.products where id=$1 and is_active=true and deleted_at is null for update", [data.productId]);
    if (!product.rowCount) fail("Ce produit n'est plus disponible.");
    const cart = await client.query("insert into public.carts(user_id) values($1) on conflict(user_id) do update set status='active',updated_at=now() returning id", [user.id]);
    const item = await client.query("insert into public.cart_items(cart_id,product_id,quantity) values($1,$2,$3) on conflict(cart_id,product_id) do update set quantity=public.cart_items.quantity+excluded.quantity,updated_at=now() returning quantity", [cart.rows[0].id, data.productId, quantity]);
    if (item.rows[0].quantity > product.rows[0].stock) fail("La quantité demandée dépasse le stock disponible.");
    await client.query("commit");
    return { ok: true };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
});

export const updateCartItem = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const user = await ensureCustomer(data.token);
  const quantity = Math.max(1, Math.min(99, Number(data.quantity) || 1));
  const db = await getDb();
  const result = await db.query(
    "update public.cart_items ci set quantity=$3,updated_at=now() from public.carts c,public.products p where ci.id=$1 and ci.cart_id=c.id and c.user_id=$2 and ci.product_id=p.id and p.stock >= $3 and p.is_active=true returning ci.id",
    [data.itemId, user.id, quantity],
  );
  if (!result.rowCount) fail("Quantité indisponible ou article introuvable.");
  return { ok: true };
});

export const removeCartItem = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const user = await ensureCustomer(data.token);
  await (await getDb()).query("delete from public.cart_items ci using public.carts c where ci.id=$1 and ci.cart_id=c.id and c.user_id=$2", [data.itemId, user.id]);
  return { ok: true };
});

export const checkout = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const user = await ensureCustomer(data.token);
  const paymentMethod = data.paymentMethod || "cash_on_delivery";
  if (paymentMethod !== "cash_on_delivery") fail("Les paiements MonCash et NatCash ne sont pas encore connectés. Choisissez le paiement à la livraison.");
  const onlinePayment = false;
  const db = await getDb();
  await releaseExpiredStockReservations(db);
  let address = data.address || {};
  if (data.addressId) {
    const saved = await db.query("select recipient_name,phone,address_line,department,city,area,landmark,delivery_instructions from public.addresses where id=$1 and user_id=$2", [data.addressId,user.id]);
    if (!saved.rowCount) fail("Adresse de livraison introuvable.");
    const a=saved.rows[0];
    address={recipientName:a.recipient_name,phone:a.phone,addressLine:a.address_line,department:a.department,city:a.city,area:a.area,landmark:a.landmark,instructions:a.delivery_instructions};
  }
  const required = ["recipientName","phone","addressLine","city"];
  if (required.some((key) => !clean(address[key], 180))) fail("Complétez le nom, le téléphone, l'adresse et la ville.");
  const client = await db.connect();
  const idem = clean(data.idempotencyKey, 100) || crypto.randomUUID();
  try {
    await client.query("begin");
    const prior = await client.query(
      "select o.id,o.order_number,p.method from public.orders o left join public.payments p on p.order_id=o.id where o.idempotency_key=$1 and o.customer_id=$2 order by p.created_at desc limit 1",
      [idem,user.id],
    );
    if (prior.rowCount) {
      await client.query("commit");
      const repeatedOnline = false;
      return { id: prior.rows[0].id, orderNumber: prior.rows[0].order_number, paymentMethod: prior.rows[0].method, paymentRequired: repeatedOnline };
    }
    const cart = await client.query("select id from public.carts where user_id=$1 and status='active' for update", [user.id]);
    if (!cart.rowCount) fail("Votre panier est vide.");
    const items = await client.query(
      "select ci.product_id,ci.quantity,p.name,p.sku,case when p.old_price is not null and p.discount_ends_at is not null and p.discount_ends_at<=now() then p.old_price else p.price end price,p.stock from public.cart_items ci join public.products p on p.id=ci.product_id where ci.cart_id=$1 and p.is_active=true and p.deleted_at is null for update of p",
      [cart.rows[0].id],
    );
    if (!items.rowCount) fail("Votre panier est vide ou contient des produits indisponibles.");
    let subtotal = 0;
    for (const item of items.rows) {
      if (item.stock < item.quantity) fail("Stock insuffisant pour : " + item.name);
      subtotal += Number(item.price) * item.quantity;
    }
    const zone = await client.query(
      "select z.id,r.fee,r.free_from from public.delivery_zones z join public.delivery_rates r on r.zone_id=z.id and r.is_active=true where z.is_active=true and lower(z.city)=lower($1) and (z.area is null or lower(z.area)=lower($2)) order by (z.area is not null) desc limit 1",
      [clean(address.city,100), clean(address.area,100)],
    );
    if (!zone.rowCount) fail("La livraison n'est pas encore configurée pour cette zone. Contactez Lama Market.");
    const deliveryFee = zone.rows[0].free_from !== null && subtotal >= Number(zone.rows[0].free_from) ? 0 : Number(zone.rows[0].fee);
    const promotion = await couponDiscount(client,data.couponCode,user.id,subtotal,true);
    const total = subtotal + deliveryFee - promotion.discount;
    const orderNumber = "LM-" + new Date().toISOString().slice(0,10).replaceAll("-","") + "-" + crypto.randomUUID().slice(0,8).toUpperCase();
    const snapshot = {
      recipientName: clean(address.recipientName,180), phone: clean(address.phone,40),
      addressLine: clean(address.addressLine,250), city: clean(address.city,100),
      area: clean(address.area,100), landmark: clean(address.landmark,180),
      instructions: clean(address.instructions,500),
    };
    const initialOrderStatus = onlinePayment ? "pending" : "confirmed";
    const initialPaymentStatus = onlinePayment ? "pending" : "cash_due";
    const order = await client.query(
      "insert into public.orders(order_number,customer_id,status,payment_status,delivery_status,subtotal,discount_total,delivery_fee,total,address_snapshot,customer_note,idempotency_key,confirmed_at) values($1,$2,$3,$4,'unassigned',$5,$6,$7,$8,$9,$10,$11,$12) returning id",
      [orderNumber,user.id,initialOrderStatus,initialPaymentStatus,subtotal,promotion.discount,deliveryFee,total,snapshot,clean(data.note,500)||null,idem,onlinePayment?null:new Date()],
    );
    if (promotion.coupon) {
      await client.query("insert into public.coupon_redemptions(coupon_id,order_id,customer_id,discount_amount) values($1,$2,$3,$4)", [promotion.coupon.id,order.rows[0].id,user.id,promotion.discount]);
    }
    for (const item of items.rows) {
      const changed = await client.query("update public.products set stock=stock-$2,updated_at=now() where id=$1 and stock >= $2 returning id", [item.product_id,item.quantity]);
      if (!changed.rowCount) fail("Le stock a changé. Actualisez votre panier.");
      const line = await client.query("insert into public.order_items(order_id,product_id,product_name,product_sku,unit_price,quantity,line_total) values($1,$2,$3,$4,$5,$6,$7) returning id", [order.rows[0].id,item.product_id,item.name,item.sku,item.price,item.quantity,Number(item.price)*item.quantity]);
      await client.query("insert into public.stock_reservations(order_item_id,product_id,quantity,status,expires_at) values($1,$2,$3,'reserved',now()+interval '48 hours')", [line.rows[0].id,item.product_id,item.quantity]);
      await client.query("insert into public.stock_movements(product_id,quantity_delta,movement_type,reference_type,reference_id,note,created_by) values($1,$2,'sale','order',$3,'Réservation au checkout',$4)", [item.product_id,-item.quantity,order.rows[0].id,user.id]);
    }
    await client.query("insert into public.payments(order_id,method,amount,status,idempotency_key,provider) values($1,$2,$3,'pending',$4,$5)", [order.rows[0].id,paymentMethod,total,"pay-"+idem,null]);
    await client.query("insert into public.deliveries(order_id,zone_id,fee,status) values($1,$2,$3,'unassigned')", [order.rows[0].id,zone.rows[0].id,deliveryFee]);
    await client.query("insert into public.order_status_history(order_id,new_status,note,actor_id) values($1,$2,$3,$4)", [order.rows[0].id,initialOrderStatus,onlinePayment?"Commande créée, paiement en attente":"Commande créée par le client",user.id]);
    const notification=await client.query("insert into public.notifications(user_id,type,title,message,data) values($1,'order_created',$2,$3,$4) returning id", [user.id,"Commande reçue","Votre commande "+orderNumber+" a été enregistrée.",{orderId:order.rows[0].id,orderNumber,paymentMethod}]);
    await client.query("delete from public.cart_items where cart_id=$1", [cart.rows[0].id]);
    await client.query("update public.carts set status='converted',updated_at=now() where id=$1", [cart.rows[0].id]);
    await client.query("commit");
    await (await import("./notifications.server")).deliverNotificationEmail(db, notification.rows[0].id);
    return { id: order.rows[0].id, orderNumber, paymentMethod, paymentRequired: onlinePayment };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
});

export const getMyOrders = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  const user = await ensureCustomer(data.token);
  const db = await getDb();
  const result = await db.query(
    `select o.id,o.order_number,o.status,o.payment_status,o.delivery_status,o.subtotal,o.discount_total,o.delivery_fee,o.total,o.currency,o.address_snapshot,o.customer_note,o.created_at,
      coalesce((select json_agg(json_build_object('name',oi.product_name,'sku',oi.product_sku,'quantity',oi.quantity,'price',oi.unit_price,'lineTotal',oi.line_total) order by oi.created_at) from public.order_items oi where oi.order_id=o.id),'[]') items,
      coalesce((select json_agg(json_build_object('status',h.new_status,'note',h.note,'createdAt',h.created_at) order by h.created_at) from public.order_status_history h where h.order_id=o.id),'[]') history,
      coalesce((select json_agg(json_build_object('method',p.method,'provider',p.provider,'amount',p.amount,'status',p.status,'externalReference',p.external_reference,'paidAt',p.paid_at) order by p.created_at desc) from public.payments p where p.order_id=o.id),'[]') payments,
      coalesce((select json_agg(json_build_object('id',r.id,'amount',r.amount,'status',r.status,'reason',r.reason,'externalReference',r.external_reference,'proofStorageKey',r.proof_storage_key,'createdAt',r.created_at,'processedAt',r.processed_at) order by r.created_at desc) from public.payment_refunds r where r.order_id=o.id),'[]') refunds
     from public.orders o where o.customer_id=$1 order by o.created_at desc`,
    [user.id],
  );
  return result.rows;
});

export const getAdminDashboard = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const db = await getDb();

  // This GET stays read-only. Reservation expiration is available through the
  // explicit ADM action and must never delay or block the sales workspace.
  const requests = [
    ["stats", () => db.query("select count(*)::int total_orders,count(*) filter(where status in ('pending','confirmed','preparing','ready_for_delivery'))::int active_orders,coalesce(sum(total) filter(where payment_status in ('paid','cash_collected')),0)::numeric(12,2) revenue from public.orders").then(result => result.rows[0] || null)],
    ["orders", () => db.query("select id,order_number,status,payment_status,delivery_status,total,created_at from public.orders order by created_at desc limit 12").then(result => result.rows)],
    ["lowStock", () => db.query("select id,name,stock,low_stock_threshold from public.products where is_active=true and stock<=low_stock_threshold order by stock asc limit 20").then(result => result.rows)],
    ["couriers", () => db.query("select up.user_id,up.display_name,up.phone,up.employment_type,up.is_active from public.courier_profiles up order by up.display_name").then(result => result.rows)],
    ["products", () => db.query("select p.id,p.name,p.description,p.category,p.price,p.old_price,p.discount_ends_at,p.stock,p.is_active,p.image_url,p.sku,p.slug,p.low_stock_threshold,coalesce((select json_agg(json_build_object('id',pi.id,'storage_key',pi.storage_key,'alt_text',pi.alt_text,'is_primary',pi.is_primary,'sort_order',pi.sort_order) order by pi.is_primary desc,pi.sort_order,pi.created_at) from public.product_images pi where pi.product_id=p.id),'[]'::json) images from public.products p where p.deleted_at is null order by p.created_at desc limit 100").then(result => result.rows)],
  ];

  const results = await mapWithConcurrency(requests, async ([key, run]) => {
    try {
      return { key, value: await run(), failed: false };
    } catch (error) {
      console.error("[admin-dashboard] section unavailable:", key, error?.code || error?.name || "database_error");
      return { key, value: null, failed: true };
    }
  }, 2);
  const sections = Object.fromEntries(results.map(result => [result.key, result]));
  const endpoint = process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/, "");
  const imageBase = endpoint ? `${endpoint}/product-images/` : "";
  const productRows = (sections.products.value || []).map(product => ({
    ...product,
    images: (product.images || []).map(image => ({
      ...image,
      url: imageBase && image.storage_key ? imageBase + image.storage_key : null,
    })),
  }));

  return {
    stats: sections.stats.value,
    orders: sections.orders.value || [],
    lowStock: sections.lowStock.value || [],
    couriers: sections.couriers.value || [],
    products: productRows,
    sectionErrors: results.filter(result => result.failed).map(result => result.key),
  };
});

export const adminCreateProduct = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const name = clean(data.name,180), category = clean(data.category,80), price = Number(data.price), stock = Math.max(0,Math.floor(Number(data.stock)||0));
  if (!name || !category || !Number.isFinite(price) || price < 0) fail("Nom, catégorie et prix valides requis.");
  const db = await getDb();
  const oldPrice=data.oldPrice===""||data.oldPrice==null?null:Number(data.oldPrice);
  const discountEndsAt=data.discountEndsAt?new Date(data.discountEndsAt):null;
  if(oldPrice!==null&&(!Number.isFinite(oldPrice)||oldPrice<=price))fail("Le prix normal doit être supérieur au prix promotionnel.");
  if(discountEndsAt&&Number.isNaN(discountEndsAt.getTime()))fail("Date de fin promotionnelle invalide.");
  const categoryRow=await db.query("select slug from public.categories where slug=$1 and is_active=true",[category]);
  if(!categoryRow.rowCount)fail("Sélectionnez une catégorie active.");
  const result = await db.query("insert into public.products(name,description,category,price,old_price,discount_ends_at,stock,image_url,is_active,sku,low_stock_threshold,sort_order) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,0) returning id", [name,clean(data.description,2000)||null,category,price,oldPrice,discountEndsAt,stock,clean(data.imageUrl,1000)||null,data.isActive===true,clean(data.sku,80)||null,Math.max(0,Number(data.lowStockThreshold)||5)]);
  if (stock > 0) await db.query("insert into public.stock_movements(product_id,quantity_delta,movement_type,note,created_by) values($1,$2,'initial','Stock initial',$3)",[result.rows[0].id,stock,admin.id]);
  if (data.imageKey) {
    const attribution = clean(data.imageAttribution, 600);
    const altText = attribution ? name + ". " + attribution : name;
    await db.query("insert into public.product_images(product_id,storage_key,alt_text,is_primary) values($1,$2,$3,true)",[result.rows[0].id,clean(data.imageKey,1024),altText]);
  }
  return { id: result.rows[0].id };
});

export const adminAdjustStock = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const delta = Math.trunc(Number(data.delta));
  if (!Number.isInteger(delta) || delta === 0) fail("Le mouvement doit être un entier non nul.");
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const before=await client.query("select name,stock,low_stock_threshold from public.products where id=$1 for update",[data.productId]);
    if(!before.rowCount)fail("Produit introuvable.");
    const p = await client.query("update public.products set stock=stock+$2,updated_at=now() where id=$1 and stock+$2>=0 returning stock",[data.productId,delta]);
    if (!p.rowCount) fail("Stock négatif interdit.");
    await client.query("insert into public.stock_movements(product_id,quantity_delta,movement_type,note,created_by) values($1,$2,'adjustment',$3,$4)",[data.productId,delta,clean(data.note,300)||"Ajustement manuel",admin.id]);
    const crossed=Number(before.rows[0].stock)>Number(before.rows[0].low_stock_threshold)&&Number(p.rows[0].stock)<=Number(before.rows[0].low_stock_threshold);
    await client.query("commit");
    if(crossed){
      await (await import("./notifications.server")).createAdminNotification(db,{
        type:"stock_low",title:"Alerte de stock faible",
        message:"Le stock de "+before.rows[0].name+" est passé sous le seuil fixé ("+p.rows[0].stock+" restant(s)).",
        data:{productId:data.productId,stock:p.rows[0].stock,threshold:before.rows[0].low_stock_threshold},
      });
    }
    return { stock: p.rows[0].stock };
  } catch(e) { await client.query("rollback"); throw e; } finally { client.release(); }
});

export const adminCreateDeliveryZone = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const city=clean(data.city,100), name=clean(data.name,100), fee=Number(data.fee);
  if(!city||!name||!Number.isFinite(fee)||fee<0) fail("Nom, ville et tarif valides requis.");
  const minDays=Math.max(0,Math.floor(Number(data.minDays)||1)),maxDays=Math.max(1,Math.floor(Number(data.maxDays)||3));
  if(maxDays<minDays)fail("Le délai maximum doit être supérieur au délai minimum.");
  const db=await getDb();
  const zone=await db.query("insert into public.delivery_zones(name,department,city,area,estimated_min_days,estimated_max_days,is_active) values($1,$2,$3,$4,$5,$6,true) returning id",[name,clean(data.department,100)||null,city,clean(data.area,100)||null,minDays,maxDays]);
  await db.query("insert into public.delivery_rates(zone_id,fee,free_from,is_active) values($1,$2,$3,true)",[zone.rows[0].id,fee,data.freeFrom===""||data.freeFrom==null?null:Number(data.freeFrom)]);
  return { id:zone.rows[0].id };
});

export const adminAssignCourier = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin=await requireRole(data.token,["admin"]);
  const db=await getDb();
  const client=await db.connect();
  try {
    await client.query("begin");
    const courier=await client.query("select user_id from public.courier_profiles where user_id=$1 and is_active=true for update",[data.courierId]);
    if(!courier.rowCount) fail("Livreur actif introuvable.");
    const assigned=await client.query("update public.deliveries d set courier_id=$2,assigned_by=$3,status='assigned',assigned_at=now(),updated_at=now() from public.orders o where d.id=$1 and d.order_id=o.id and o.status<>'cancelled' and d.status in ('unassigned','failed') returning d.order_id",[data.deliveryId,data.courierId,admin.id]);
    if(!assigned.rowCount) fail("Livraison introuvable ou déjà attribuée.");
    await client.query("update public.orders set delivery_status='assigned',updated_at=now() where id=$1",[assigned.rows[0].order_id]);
    await client.query("insert into public.delivery_events(delivery_id,status,note,actor_id) values($1,'assigned','Livreur affecté',$2)",[data.deliveryId,admin.id]);
    await client.query("insert into public.notifications(user_id,type,title,message,data) values($1,'delivery_assigned','Nouvelle livraison','Une livraison vous a été attribuée.',$2)",[data.courierId,{deliveryId:data.deliveryId}]);
    await client.query("commit");
    return {ok:true};
  } catch(e){await client.query("rollback");throw e;}finally{client.release();}
});

export const getCourierDeliveries = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  const courier=await requireRole(data.token,["courier"]);
  const db=await getDb();
  const result=await db.query("select d.id,d.status,d.fee,d.scheduled_at,d.recipient_name,d.proof_url,d.failure_reason,d.courier_note,o.id order_id,o.order_number,o.total,o.payment_status,o.address_snapshot,o.customer_note from public.deliveries d join public.orders o on o.id=d.order_id where d.courier_id=$1 order by d.created_at desc",[courier.id]);
  return result.rows;
});

export const updateCourierLiveLocation = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const courier=await requireRole(data.token,["courier"]);
  const position=readLiveLocation(data);
  const db=await getDb();
  const client=await db.connect();
  try{
    await client.query("begin");
    const active=await client.query(
      "select id from public.deliveries where courier_id=$1 and status='in_transit' order by id for update",
      [courier.id],
    );
    if(!active.rowCount)fail("Aucune livraison en cours n'autorise le suivi GPS.");
    for(const delivery of active.rows){
      await appendDeliveryRoutePoint(client,{
        deliveryId:delivery.id,courierId:courier.id,position,
      });
    }
    const result=await client.query(
      `insert into public.delivery_live_locations(delivery_id,courier_id,latitude,longitude,accuracy_m,heading_deg,speed_mps,recorded_at)
       select d.id,d.courier_id,$2,$3,$4,$5,$6,now()
       from public.deliveries d
       where d.courier_id=$1 and d.status='in_transit'
       on conflict(delivery_id) do update set
         courier_id=excluded.courier_id,latitude=excluded.latitude,longitude=excluded.longitude,
         accuracy_m=excluded.accuracy_m,heading_deg=excluded.heading_deg,speed_mps=excluded.speed_mps,recorded_at=now()
       where public.delivery_live_locations.courier_id=excluded.courier_id
       returning delivery_id`,
      [courier.id,position.latitude,position.longitude,position.accuracy,position.heading,position.speed],
    );
    if(!result.rowCount)fail("Aucune livraison en cours n'autorise le suivi GPS.");
    await client.query("commit");
    return {updated:result.rowCount};
  }catch(error){
    await client.query("rollback");
    throw error;
  }finally{
    client.release();
  }
});

export const courierUpdateDelivery = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const courier=await requireRole(data.token,["courier"]);
  const allowed=["preparing","in_transit","delivered","failed","returned"];
  if(!allowed.includes(data.status)) fail("Statut de livraison invalide.");
  const gpsLocation=data.status==="in_transit"?readLiveLocation(data.location):null;
  const db=await getDb();
  const client=await db.connect();
  try{
    await client.query("begin");
    const delivery=await client.query("select d.id,d.order_id,d.status,o.status order_status,o.customer_id,o.order_number,o.payment_status from public.deliveries d join public.orders o on o.id=d.order_id where d.id=$1 and d.courier_id=$2 for update",[data.deliveryId,courier.id]);
    if(!delivery.rowCount) fail("Livraison introuvable.");
    const transitions = { assigned:["preparing","in_transit","failed"], preparing:["in_transit","failed"], in_transit:["delivered","failed"], failed:["in_transit","returned"], returned:[], delivered:[] };
    if (!(transitions[delivery.rows[0].status] || []).includes(data.status)) fail("Cette transition de livraison n'est pas autorisée.");
    if (data.status === "failed" && !clean(data.failureReason,500)) fail("Indiquez la raison de l'échec de livraison.");
    if (data.status === "returned" && !clean(data.note,500)) fail("Ajoutez une note expliquant le retour.");
    const proofKey = clean(data.proofUrl,1024);
    if (proofKey && !proofKey.startsWith("delivery-proofs/")) fail("La preuve doit provenir du stockage sécurisé des livraisons.");
    if (data.status === "delivered" && delivery.rows[0].payment_status === "cash_due" && data.cashCollected !== true) fail("Confirmez la réception du paiement en espèces avant de clôturer cette livraison.");
    await client.query("update public.deliveries set status=$2,picked_up_at=case when $2='in_transit' then now() else picked_up_at end,delivered_at=case when $2='delivered' then now() else delivered_at end,recipient_name=$3,proof_url=$4,failure_reason=$5,courier_note=$6,updated_at=now() where id=$1",[data.deliveryId,data.status,clean(data.recipientName,120)||null,proofKey||null,clean(data.failureReason,500)||null,clean(data.note,500)||null]);
    if(gpsLocation){
      await appendDeliveryRoutePoint(client,{
        deliveryId:data.deliveryId,courierId:courier.id,position:gpsLocation,force:true,
      });
      await client.query(
        "insert into public.delivery_live_locations(delivery_id,courier_id,latitude,longitude,accuracy_m,heading_deg,speed_mps,recorded_at) values($1,$2,$3,$4,$5,$6,$7,now()) on conflict(delivery_id) do update set courier_id=excluded.courier_id,latitude=excluded.latitude,longitude=excluded.longitude,accuracy_m=excluded.accuracy_m,heading_deg=excluded.heading_deg,speed_mps=excluded.speed_mps,recorded_at=now()",
        [data.deliveryId,courier.id,gpsLocation.latitude,gpsLocation.longitude,gpsLocation.accuracy,gpsLocation.heading,gpsLocation.speed],
      );
    }else{
      await client.query("delete from public.delivery_live_locations where delivery_id=$1 and courier_id=$2",[data.deliveryId,courier.id]);
    }
    await client.query("update public.orders set delivery_status=$2,updated_at=now() where id=$1",[delivery.rows[0].order_id,data.status]);
    await client.query("insert into public.delivery_events(delivery_id,status,note,proof_url,actor_id) values($1,$2,$3,$4,$5)",[data.deliveryId,data.status,clean(data.note,500)||null,proofKey||null,courier.id]);
    if(data.status==="delivered"){
      if(data.cashCollected===true){
        await client.query("update public.payments set status='cash_collected',paid_at=now(),updated_at=now() where order_id=$1 and method='cash_on_delivery'",[delivery.rows[0].order_id]);
        await client.query("update public.orders set payment_status='cash_collected' where id=$1",[delivery.rows[0].order_id]);
      }
      await client.query("update public.orders set status='completed',completed_at=now(),updated_at=now() where id=$1 and payment_status in ('paid','cash_collected')",[delivery.rows[0].order_id]);
      await client.query("update public.stock_reservations set status='consumed',consumed_at=now() where order_item_id in(select id from public.order_items where order_id=$1) and status='reserved'",[delivery.rows[0].order_id]);
    }
    if(data.status==="returned"){
      const reservations=await client.query("select id,product_id,quantity from public.stock_reservations where order_item_id in(select id from public.order_items where order_id=$1) and status='reserved' for update",[delivery.rows[0].order_id]);
      for(const reservation of reservations.rows){
        await client.query("update public.products set stock=stock+$2,updated_at=now() where id=$1",[reservation.product_id,reservation.quantity]);
        await client.query("insert into public.stock_movements(product_id,quantity_delta,movement_type,reference_type,reference_id,note,created_by) values($1,$2,'return','order',$3,'Stock retourné après échec de remise',$4)",[reservation.product_id,reservation.quantity,delivery.rows[0].order_id,courier.id]);
        await client.query("update public.stock_reservations set status='released',released_at=now() where id=$1",[reservation.id]);
      }
      await client.query("update public.payments set status='cancelled',updated_at=now() where order_id=$1 and status='pending'",[delivery.rows[0].order_id]);
      await client.query("update public.orders set status='cancelled',payment_status=case when payment_status in ('cash_due','unpaid') then 'unpaid' when payment_status='pending' then 'failed' else payment_status end,cancelled_at=now(),updated_at=now() where id=$1",[delivery.rows[0].order_id]);
      await client.query("insert into public.order_status_history(order_id,previous_status,new_status,note,actor_id) values($1,$2,'cancelled',$3,$4)",[delivery.rows[0].order_id,delivery.rows[0].order_status,clean(data.note,500),courier.id]);
    }

    await client.query("commit");
    const titles={preparing:"Commande en préparation",in_transit:"Commande en cours de livraison",delivered:"Commande remise",failed:"Échec de livraison",returned:"Commande retournée"};
    const messages={
      preparing:"La commande "+delivery.rows[0].order_number+" est en préparation.",
      in_transit:"La commande "+delivery.rows[0].order_number+" est en route vers votre adresse.",
      delivered:"La commande "+delivery.rows[0].order_number+" a été remise au destinataire.",
      failed:"La livraison de la commande "+delivery.rows[0].order_number+" n'a pas abouti : "+clean(data.failureReason,500),
      returned:"La commande "+delivery.rows[0].order_number+" a été retournée à la boutique. Contactez Lama Market si un paiement a déjà été effectué.",
    };
    await (await import("./notifications.server")).createNotification(db,{
      userId:delivery.rows[0].customer_id,type:"delivery_"+data.status,
      title:titles[data.status]||"Mise à jour de livraison",
      message:messages[data.status]||"Le statut de votre livraison a été modifié.",
      data:{orderId:delivery.rows[0].order_id,orderNumber:delivery.rows[0].order_number,status:data.status},
    });
    if(data.status==="failed"||data.status==="returned"){
      try {
        await (await import("./notifications.server")).createAdminNotification(db,{
          type:"delivery_attention",
          title:data.status==="failed"?"Échec de livraison à traiter":"Retour de commande",
          message:"La commande "+delivery.rows[0].order_number+" nécessite une action administrative. "+(clean(data.failureReason,300)||clean(data.note,300)),
          data:{orderId:delivery.rows[0].order_id,deliveryId:data.deliveryId,status:data.status},
        });
      } catch (notificationError) {
        console.error("L'alerte administrative de livraison n'a pas pu être envoyée.", notificationError);
      }
    }
    return {ok:true};

  }catch(e){await client.query("rollback");throw e;}finally{client.release();}
});

export const getMyNotifications = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  const user=await requireUser(data.token);
  const db=await getDb();
  const result=await db.query("select n.id,n.type,n.title,n.message,n.data,n.read_at,n.created_at,d.status email_status,d.error_message email_error from public.notifications n left join public.notification_deliveries d on d.notification_id=n.id and d.channel='email' where n.user_id=$1 order by n.created_at desc limit 50",[user.id]);
  return result.rows;
});

export const getAdminReports = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token,["admin"]);
  const db=await getDb();
  const requests=[
    ["summary",()=>db.query(`select count(*) filter(where o.payment_status in ('paid','cash_collected','partially_refunded','refunded'))::int paid_orders,
      count(*)::int total_orders,
      coalesce(sum(o.total) filter(where o.payment_status in ('paid','cash_collected','partially_refunded','refunded')),0)::numeric(12,2) gross_revenue,
      coalesce(sum(o.total-coalesce((select sum(r.amount) from public.payment_refunds r where r.order_id=o.id and r.status='completed'),0))
        filter(where o.payment_status in ('paid','cash_collected','partially_refunded','refunded')),0)::numeric(12,2) net_collected,
      coalesce(avg(o.total-coalesce((select sum(r.amount) from public.payment_refunds r where r.order_id=o.id and r.status='completed'),0))
        filter(where o.payment_status in ('paid','cash_collected','partially_refunded') and o.total>coalesce((select sum(r.amount) from public.payment_refunds r where r.order_id=o.id and r.status='completed'),0)),0)::numeric(12,2) average_order,
      count(*) filter(where o.payment_status='pending')::int pending_payments,
      count(*) filter(where o.payment_status='failed')::int failed_payments
      from public.orders o`).then(result=>result.rows[0]||null)],
    ["daily",()=>db.query(`select date_trunc('day',o.created_at)::date as sales_day,count(*)::int orders,
      coalesce(sum(o.total-coalesce((select sum(r.amount) from public.payment_refunds r where r.order_id=o.id and r.status='completed'),0)),0)::numeric(12,2) sales
      from public.orders o where o.created_at>=now()-interval '90 days'
        and o.payment_status in ('paid','cash_collected','partially_refunded','refunded')
        and o.status<>'cancelled' group by 1 order by 1`).then(result=>result.rows)],
    ["topProducts",()=>db.query("select oi.product_name,sum(oi.quantity)::int quantity,sum(oi.line_total)::numeric(12,2) sales from public.order_items oi join public.orders o on o.id=oi.order_id where o.payment_status in ('paid','cash_collected','partially_refunded','refunded') and o.status<>'cancelled' and o.delivery_status<>'returned' group by oi.product_name order by quantity desc limit 20").then(result=>result.rows)],
    ["paymentMethods",()=>db.query(`select p.method,count(*)::int transactions,
      coalesce(sum(p.amount-coalesce((select sum(r.amount) from public.payment_refunds r where r.payment_id=p.id and r.status='completed'),0))
        filter(where p.status in ('paid','cash_collected','partially_refunded','refunded')),0)::numeric(12,2) collected,
      count(*) filter(where p.status='pending')::int pending,
      count(*) filter(where p.status='failed')::int failed
      from public.payments p group by p.method order by p.method`).then(result=>result.rows)],
    ["stock",()=>db.query("select id,name,sku,category,stock,low_stock_threshold,is_active from public.products where deleted_at is null order by stock asc,name limit 500").then(result=>result.rows)],
  ];
  const results=await mapWithConcurrency(requests,async([key,run])=>{
    try{return {key,value:await run(),failed:false};}
    catch(error){
      console.error("[admin-reports] section unavailable:",key,error?.code||error?.name||"database_error");
      return {key,value:null,failed:true};
    }
  },2);
  const sections=Object.fromEntries(results.map(result=>[result.key,result]));
  return {
    summary:sections.summary.value,
    daily:sections.daily.value||[],
    topProducts:sections.topProducts.value||[],
    paymentMethods:sections.paymentMethods.value||[],
    stock:sections.stock.value||[],
    sectionErrors:results.filter(result=>result.failed).map(result=>result.key),
  };
});


export const adminCreateCourier = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const db = await getDb();
  const email = clean(data.email, 254).toLowerCase();
  const phone = clean(data.phone, 40);
  const displayName = clean(data.displayName, 120);
  if (!email || !phone || !displayName) fail("E-mail, nom et téléphone du livreur sont requis.");
  const found = await db.query('select id from neon_auth."user" where lower(email)=lower($1) limit 1', [email]);
  if (!found.rowCount) fail("Ce compte doit d'abord être créé par son titulaire dans Lama Market.");
  const userId = found.rows[0].id;
  await db.query("insert into public.user_roles(user_id,role,created_by) values($1,'courier',$2) on conflict(user_id,role) do update set is_active=true", [userId, admin.id]);
  await db.query("insert into public.courier_profiles(user_id,phone,display_name,employment_type,is_active) values($1,$2,$3,$4,true) on conflict(user_id) do update set phone=excluded.phone,display_name=excluded.display_name,employment_type=excluded.employment_type,is_active=true,updated_at=now()", [userId, phone, displayName, data.employmentType === "employee" ? "employee" : "mandated"]);
  return { ok: true, userId };
});

export const adminUpdateOrderStatus = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const allowed = ["confirmed","preparing","ready_for_delivery","completed","cancelled"];
  if (!allowed.includes(data.status)) fail("Statut de commande invalide.");
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const order = await client.query("select id,customer_id,order_number,status,delivery_status,payment_status from public.orders where id=$1 for update", [data.orderId]);
    if (!order.rowCount) fail("Commande introuvable.");
    const transitions = {
      pending: ["confirmed", "cancelled"],
      confirmed: ["preparing", "cancelled"],
      preparing: ["ready_for_delivery", "cancelled"],
      ready_for_delivery: ["completed", "cancelled"],
      completed: [],
      cancelled: [],
    };
    if (!(transitions[order.rows[0].status] || []).includes(data.status)) {
      fail("Cette étape n'est pas autorisée depuis le statut actuel de la commande.");
    }
    if (data.status === "completed" && (order.rows[0].delivery_status !== "delivered" || !["paid","cash_collected"].includes(order.rows[0].payment_status))) {
      fail("Une commande ne peut être terminée qu'après livraison et règlement confirmé.");
    }
    if (data.status === "cancelled") {
      if (order.rows[0].delivery_status === "delivered") fail("Cette commande a déjà été remise au destinataire. Traitez-la depuis le service client.");
      if (["paid","cash_collected","partially_refunded"].includes(order.rows[0].payment_status)) fail("Cette commande a déjà reçu un paiement. Enregistrez d'abord le remboursement avant l'annulation.");
      const reservations = await client.query("select product_id,quantity from public.stock_reservations where order_item_id in(select id from public.order_items where order_id=$1) and status='reserved' for update", [data.orderId]);
      for (const reservation of reservations.rows) {
        await client.query("update public.products set stock=stock+$2,updated_at=now() where id=$1", [reservation.product_id,reservation.quantity]);
        await client.query("insert into public.stock_movements(product_id,quantity_delta,movement_type,reference_type,reference_id,note,created_by) values($1,$2,'reservation_release','order',$3,'Libération après annulation',$4)", [reservation.product_id,reservation.quantity,data.orderId,admin.id]);
      }
      await client.query("update public.stock_reservations set status='released',released_at=now() where order_item_id in(select id from public.order_items where order_id=$1) and status='reserved'", [data.orderId]);
      await client.query("update public.deliveries set status='returned',updated_at=now() where order_id=$1 and status not in('delivered','returned')", [data.orderId]);
      await client.query("delete from public.delivery_live_locations where delivery_id in(select id from public.deliveries where order_id=$1)", [data.orderId]);
      await client.query("update public.payments set status='cancelled',updated_at=now() where order_id=$1 and status='pending'", [data.orderId]);
      await client.query("update public.orders set payment_status=case when payment_status in ('cash_due','unpaid') then 'unpaid' when payment_status='pending' then 'failed' else payment_status end,delivery_status='returned',cancelled_at=now(),updated_at=now() where id=$1", [data.orderId]);
    }
    await client.query("update public.orders set status=$2,updated_at=now() where id=$1", [data.orderId,data.status]);
    await client.query("insert into public.order_status_history(order_id,previous_status,new_status,note,actor_id) values($1,$2,$3,$4,$5)", [data.orderId,order.rows[0].status,data.status,clean(data.note,500)||null,admin.id]);
    await client.query("commit");
    const labels={confirmed:"confirmée",preparing:"en préparation",ready_for_delivery:"prête à être livrée",completed:"terminée",cancelled:"annulée"};
    await (await import("./notifications.server")).createNotification(db,{
      userId:order.rows[0].customer_id,type:"order_"+data.status,
      title:"Mise à jour de votre commande",
      message:"Votre commande "+order.rows[0].order_number+" est maintenant "+(labels[data.status]||data.status)+".",
      data:{orderId:data.orderId,orderNumber:order.rows[0].order_number,status:data.status},
    });
    if(data.status==="cancelled"){
      try {
        await (await import("./notifications.server")).createAdminNotification(db,{
          type:"order_cancelled",
          title:"Commande annulée",
          message:"La commande "+order.rows[0].order_number+" a été annulée par l'administration.",
          data:{orderId:data.orderId,orderNumber:order.rows[0].order_number},
        });
      } catch (notificationError) {
        console.error("L'alerte administrative d'annulation n'a pas pu être envoyée.", notificationError);
      }
    }
    return {ok:true};

  } catch(e) { await client.query("rollback"); throw e; } finally { client.release(); }
});

export const getAdminDeliveries = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const db = await getDb();
  const result = await db.query("select d.id,d.status,d.fee,d.scheduled_at,d.proof_url,d.failure_reason,d.courier_note,o.id order_id,o.order_number,o.status order_status,o.total,o.payment_status,o.address_snapshot,o.customer_id,cp.display_name courier_name,cp.user_id courier_id from public.deliveries d join public.orders o on o.id=d.order_id left join public.courier_profiles cp on cp.user_id=d.courier_id order by d.created_at desc limit 50");
  return result.rows;
});

export const getAdminFieldCouriers = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const db=await getDb();
  const result=await db.query(
    `with active_deliveries as (
       select d.id,d.courier_id,o.order_number
       from public.deliveries d join public.orders o on o.id=d.order_id
       where d.status='in_transit' and d.courier_id is not null
     ),
     latest_location as (
       select distinct on (l.courier_id) l.courier_id,
         case when l.recorded_at>=now()-interval '60 seconds' then l.latitude end latitude,
         case when l.recorded_at>=now()-interval '60 seconds' then l.longitude end longitude,
         case when l.recorded_at>=now()-interval '60 seconds' then l.accuracy_m end accuracy_m,
         l.recorded_at
       from public.delivery_live_locations l
       join active_deliveries a on a.id=l.delivery_id
       order by l.courier_id,l.recorded_at desc
     ),
     courier_summary as (
       select courier_id,count(*)::int active_deliveries,
         array_agg(order_number order by order_number) order_numbers
       from active_deliveries group by courier_id
     )
     select cp.user_id courier_id,cp.display_name courier_name,cp.phone courier_phone,
       s.active_deliveries,s.order_numbers,l.latitude,l.longitude,l.accuracy_m,l.recorded_at
     from courier_summary s
     join public.courier_profiles cp on cp.user_id=s.courier_id
     left join latest_location l on l.courier_id=s.courier_id
     order by cp.display_name`,
  );
  return result.rows;
});


export const adminListDailyRouteReports = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token,["admin"]);
  const result=await (await getDb()).query(
    `select r.report_date,r.period_start,r.period_end,r.sha256,r.delivery_count,r.point_count,
       r.route_pdf_count,r.email_status,r.email_recipient_count,r.created_at,
       coalesce((
         select json_agg(json_build_object(
           'id',p.id,'delivery_id',p.delivery_id,'order_number',o.order_number,
           'courier_name',cp.display_name,'point_count',p.point_count,'sha256',p.sha256
         ) order by o.order_number)
         from public.delivery_route_pdf_reports p
         join public.deliveries d on d.id=p.delivery_id
         join public.orders o on o.id=d.order_id
         join public.courier_profiles cp on cp.user_id=p.courier_id
         where p.report_date=r.report_date
       ),'[]'::json) route_pdfs
     from public.daily_delivery_route_reports r
     order by r.report_date desc limit 90`,
  );
  return result.rows;
});

export const adminGetDailyRouteReportDownloadUrl = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token,["admin"]);
  const report=await (await getDb()).query(
    "select storage_key from public.daily_delivery_route_reports where report_date=$1::date",
    [data.reportDate],
  );
  if(!report.rowCount)fail("Rapport journalier GPS introuvable.",404);
  const storage=await import("./storage.server");
  return {url:await storage.createRoutePdfDownload({key:report.rows[0].storage_key})};
});

export const adminGetDeliveryRoutePdfDownloadUrl = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token,["admin"]);
  const report=await (await getDb()).query(
    "select storage_key from public.delivery_route_pdf_reports where id=$1",
    [data.routeReportId],
  );
  if(!report.rowCount)fail("Dossier individuel de parcours introuvable.",404);
  const storage=await import("./storage.server");
  return {url:await storage.createRoutePdfDownload({key:report.rows[0].storage_key})};
});

export const getStorefrontSettings = createServerFn({ method: "GET" }).handler(async () => {
  const result = await (await getDb()).query(
    "select key,value from public.store_settings where key in ('hero_cover_url','store_location','store_announcement')",
  );
  const settings = Object.fromEntries(result.rows.map((row) => [row.key,row.value]));
  const cover = settings.hero_cover_url;
  const savedLocation = settings.store_location;
  const latitude = Number(savedLocation?.latitude);
  const longitude = Number(savedLocation?.longitude);
  const storeLocation = savedLocation &&
    Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
      ? { label: clean(savedLocation.label || "Lama Market",120), latitude, longitude }
      : null;
  const announcements = readStorefrontAnnouncements(settings.store_announcement)
    .filter((item) => item.isActive && item.text && item.flyerUrl);

  return {
    heroCoverUrl: typeof cover === "string" ? cover : cover?.url ?? null,
    storeLocation,
    announcements,
    announcement: announcements[0] || null,
  };
});

export const getAdminStorefrontAnnouncement = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const result = await (await getDb()).query(
    "select value from public.store_settings where key='store_announcement' limit 1",
  );
  return readStorefrontAnnouncements(result.rows[0]?.value);
});

export const getAnnouncementFlyerUploadUrl = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const storage = await import("./storage.server");
  return storage.createAnnouncementFlyerUpload({
    contentType: data.contentType,
    size: Number(data.size),
  });
});

export const saveStorefrontAnnouncement = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const submitted = Array.isArray(data.announcements)
    ? data.announcements
    : [{ id: data.id, text: data.text, flyerUrl: data.flyerUrl, isActive: data.isActive }];
  if (submitted.length > 12) fail("La boutique peut conserver 12 annonces au maximum.");

  const endpoint = process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/, "");
  const allowedPrefix = endpoint ? `${endpoint}/product-images/site/announcements/` : "";
  const seenIds = new Set();
  const announcements = submitted.map((item, index) => {
    const id = clean(item?.id, 80) || `announcement-${index + 1}`;
    if (seenIds.has(id)) fail("Chaque annonce doit avoir un identifiant unique.");
    seenIds.add(id);
    const text = String(item?.text ?? "").trim();
    const flyerUrl = clean(item?.flyerUrl, 2000);
    const isActive = item?.isActive === true;
    if (text.length > 700) fail("Le texte d’une annonce doit contenir 700 caractères maximum.");
    const validFlyerUrl = Boolean(
      allowedPrefix &&
      flyerUrl.startsWith(allowedPrefix) &&
      /\.(gif|png|jpe?g|webp)$/i.test(flyerUrl),
    );
    if (flyerUrl && !validFlyerUrl) fail("L’adresse d’un flyer n’est pas valide.");
    if (isActive && (!text || !validFlyerUrl)) {
      fail("Une annonce publiée doit contenir un texte et un flyer valide.");
    }
    return {
      id,
      text,
      flyerUrl: validFlyerUrl ? flyerUrl : "",
      isActive,
      updatedAt: new Date().toISOString(),
    };
  }).filter((item) => item.text || item.flyerUrl || item.isActive);

  const value = JSON.stringify({
    items: announcements,
    updatedAt: new Date().toISOString(),
  });
  await (await getDb()).query(
    "insert into public.store_settings(key,value,updated_by,updated_at) values('store_announcement',$1::jsonb,$2,now()) on conflict(key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now()",
    [value, admin.id],
  );
  return { ok: true, announcements };
});


export const adminDeleteStorefrontAnnouncement = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const announcementId = clean(data.announcementId, 80);
  if (!announcementId) fail("Identifiant d’annonce invalide.");

  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const current = await client.query(
      "select value from public.store_settings where key='store_announcement' limit 1 for update",
    );
    const announcements = readStorefrontAnnouncements(current.rows[0]?.value);
    const target = announcements.find((item) => item.id === announcementId);
    if (!target) fail("Cette annonce n’existe plus.", 404);

    // Remove the exact owned flyer before committing the metadata change.
    // If storage rejects the deletion, the database row remains intact.
    if (target.flyerUrl) {
      const storage = await import("./storage.server");
      await storage.deleteAnnouncementFlyer({ publicUrl: target.flyerUrl });
    }

    const remaining = announcements.filter((item) => item.id !== announcementId);
    const value = JSON.stringify({
      items: remaining,
      updatedAt: new Date().toISOString(),
    });
    await client.query(
      "insert into public.store_settings(key,value,updated_by,updated_at) values('store_announcement',$1::jsonb,$2,now()) on conflict(key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now()",
      [value, admin.id],
    );
    await client.query("commit");
    return { ok: true, announcementId, flyerDeleted: Boolean(target.flyerUrl), announcements: remaining };
  } catch (error) {
    try { await client.query("rollback"); } catch {}
    throw error;
  } finally {
    client.release();
  }
});

export const adminSaveStoreLocation = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token,["admin"]);
  const latitude = Number(data.latitude);
  const longitude = Number(data.longitude);
  const label = clean(data.label || "Lama Market",120);
  if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||
     !Number.isFinite(longitude)||longitude < -180||longitude > 180) {
    fail("Saisissez des coordonnées GPS valides pour la boutique.");
  }
  const value = JSON.stringify({label,latitude,longitude,savedAt:new Date().toISOString()});
  await (await getDb()).query(
    "insert into public.store_settings(key,value,updated_by,updated_at) values('store_location',$1::jsonb,$2,now()) on conflict(key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now()",
    [value,admin.id],
  );
  return {ok:true,storeLocation:{label,latitude,longitude}};
});

export const getCoverImageUploadUrl = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const storage = await import("./storage.server");
  return storage.createCoverUpload({ contentType: data.contentType, size: Number(data.size) });
});

export const saveStorefrontCover = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const endpoint = process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/, "");
  const publicUrl = clean(data.publicUrl, 2000);
  const allowedPrefix = endpoint ? `${endpoint}/product-images/site/covers/` : "";
  if (!allowedPrefix || !publicUrl.startsWith(allowedPrefix) || !/\.(gif|png|jpe?g|webp)$/i.test(publicUrl)) {
    fail("L'adresse de la couverture n'est pas valide.");
  }
  const db = await getDb();
  await db.query(
    "insert into public.store_settings(key,value,updated_by,updated_at) values('hero_cover_url',to_jsonb($2::text),$1,now()) on conflict(key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=now()",
    [admin.id, publicUrl],
  );
  return { ok: true, heroCoverUrl: publicUrl };
});


export const getProductImageUploadUrl = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const storage = await import("./storage.server");
  return storage.createProductUpload({ contentType: data.contentType, size: Number(data.size) });
});

function safeOpenverseThumbnail(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

export const searchProductImages = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireStoreStaff(data.token, ["catalog_editor"]);
  const query = clean(data.query, 160);
  if (query.length < 2) fail("Saisissez au moins deux caractères pour rechercher une image.");
  const page = Math.max(1, Math.min(1000, Math.trunc(Number(data.page) || 1)));
  const pageSize = 20;
  const url = new URL("https://api.openverse.org/v1/images/");
  url.searchParams.set("q", query);
  url.searchParams.set("page", String(page));
  url.searchParams.set("page_size", String(pageSize));
  url.searchParams.set("license_type", "commercial,modification");
  url.searchParams.set("mature", "false");
  let response;
  try { response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) }); }
  catch { fail("La recherche d'images est momentanément indisponible. Réessayez."); }
  if (!response.ok) fail(response.status === 429 ? "La recherche d'images est temporairement limitée. Réessayez plus tard." : "Le service de recherche d'images n'a pas répondu correctement.", 502);
  const payload = await response.json().catch(() => null);
  const results = (payload?.results || []).filter((item) => /^[0-9a-f-]{36}$/i.test(String(item.id || ""))).map((item) => ({
    id: item.id, title: clean(item.title || "Image sans titre", 180),
    thumbnail: safeOpenverseThumbnail(item.thumbnail) || safeOpenverseThumbnail(item.url) || ("https://api.openverse.org/v1/images/" + encodeURIComponent(item.id) + "/thumb/"),
    sourceImageUrl: safeOpenverseThumbnail(item.url) || null,
    creator: clean(item.creator || "Auteur non renseigné", 120), creatorUrl: item.creator_url || null,
    license: clean(item.license || "Licence non renseignée", 30), licenseVersion: clean(item.license_version || "", 20),
    licenseUrl: item.license_url || null, sourceUrl: item.foreign_landing_url || null,
    attribution: clean(item.attribution || "", 600), width: Number(item.width) || null, height: Number(item.height) || null,
  }));
  const total = Number(payload?.result_count) || results.length;
  return { results, total, page, pageSize, hasMore: page * pageSize < total };
});

export const adminImportProductImage = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireStoreStaff(data.token, ["catalog_editor"]);
  const imageId = clean(data.imageId, 50);
  if (!/^[0-9a-f-]{36}$/i.test(imageId)) fail("Image sélectionnée invalide.");
  const storage = await import("./storage.server");
  return storage.importOpenverseProductImage({ imageId });
});


export const adminUpdateProduct = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const name=clean(data.name,180), category=clean(data.category,80), price=Number(data.price);
  if(!name||!category||!Number.isFinite(price)||price<0) fail("Nom, catégorie et prix valides requis.");
  const db=await getDb();
  const categoryRow=await db.query("select slug from public.categories where slug=$1 and is_active=true",[category]);
  if(!categoryRow.rowCount)fail("Sélectionnez une catégorie active.");
  const oldPrice = data.oldPrice === "" || data.oldPrice == null ? null : Number(data.oldPrice);
  if (oldPrice !== null && (!Number.isFinite(oldPrice) || oldPrice <= price)) fail("Le prix normal doit être supérieur au prix actuel.");
  const discountEndsAt = data.discountEndsAt ? new Date(data.discountEndsAt) : null;
  if (discountEndsAt && Number.isNaN(discountEndsAt.getTime())) fail("Date de fin promotionnelle invalide.");
  const thresholdValue=data.lowStockThreshold;
  const lowStockThreshold=thresholdValue===""||thresholdValue==null||!Number.isFinite(Number(thresholdValue))?5:Math.max(0,Number(thresholdValue));
  const result=await db.query("update public.products set name=$2,description=$3,category=$4,price=$5,old_price=$6,discount_ends_at=$7,image_url=$8,is_active=$9,low_stock_threshold=$10,updated_at=now() where id=$1 and deleted_at is null returning id",[data.productId,name,clean(data.description,2000)||null,category,price,oldPrice,discountEndsAt,clean(data.imageUrl,1000)||null,data.isActive===true,lowStockThreshold]);
  if(!result.rowCount) fail("Produit introuvable.");
  return {ok:true};
});

export const adminArchiveProduct = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const db=await getDb();
  const result=await db.query("update public.products set is_active=false,deleted_at=now(),updated_at=now() where id=$1 and deleted_at is null returning id",[data.productId]);
  if(!result.rowCount) fail("Produit introuvable.");
  return {ok:true};
});

export const markNotificationRead = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const user=await requireUser(data.token);
  await (await getDb()).query("update public.notifications set read_at=now() where id=$1 and user_id=$2",[data.notificationId,user.id]);
  return {ok:true};
});


// Internal employees of the single Lama Market store. These are not marketplace sellers.
async function requireStoreStaff(token, allowed = []) {
  const user = await requireUser(token);
  const db = await getDb();
  const admin = await db.query("select 1 from public.user_roles where user_id=$1 and role='admin' and is_active=true", [user.id]);
  if (admin.rowCount) return { ...user, staffRole: "admin" };
  const result = await db.query("select staff_role from public.staff_members where user_id=$1 and is_active=true", [user.id]);
  if (!result.rowCount) fail("Accès réservé à l'équipe de Lama Market.", 403);
  const staffRole = result.rows[0].staff_role;
  if (allowed.length && !allowed.includes(staffRole)) fail("Cette action ne fait pas partie de vos responsabilités.", 403);
  return { ...user, staffRole };
}

export const getStaffWorkspace = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token);
  const db = await getDb();
  const canSeeOrders = ["admin","manager","cashier","fulfillment"].includes(staff.staffRole);
  const canSeePayments = ["admin","manager","cashier"].includes(staff.staffRole);
  const canSeeProducts = ["admin","manager","inventory"].includes(staff.staffRole);
  const canPrepareOrders = ["admin","manager","fulfillment"].includes(staff.staffRole);
  const capabilities = {
    orders: canSeeOrders,
    orderPreparation: canPrepareOrders,
    payments: canSeePayments,
    inventory: canSeeProducts,
    catalog: staff.staffRole === "catalog_editor",
    teamManagement: staff.staffRole === "admin",
  };
  const orderDetails = canPrepareOrders ? ",o.address_snapshot,o.customer_note" : "";

  const requests = [
    ["orders", canSeeOrders ? () => db.query("select o.id,o.order_number,o.status,o.payment_status,o.delivery_status,o.total,o.created_at,coalesce(json_agg(json_build_object('name',oi.product_name,'quantity',oi.quantity)) filter(where oi.id is not null),'[]') items" + orderDetails + " from public.orders o left join public.order_items oi on oi.order_id=o.id where o.status not in ('completed','cancelled') group by o.id order by o.created_at asc limit 40").then(result => result.rows) : null],
    ["products", canSeeProducts ? () => db.query("select id,name,sku,stock,low_stock_threshold,is_active from public.products where deleted_at is null order by name limit 150").then(result => result.rows) : null],
    ["payments", canSeePayments ? () => db.query("select p.id,p.order_id,p.method,p.amount,p.status,p.external_reference,p.paid_at,p.created_at,o.order_number,o.payment_status,o.status order_status,o.delivery_status from public.payments p join public.orders o on o.id=p.order_id order by coalesce(p.paid_at,p.created_at) desc limit 100").then(result => result.rows) : null],
    ["cashQueue", canSeePayments ? () => db.query("select p.id,p.order_id,p.method,p.amount,p.status,p.external_reference,p.paid_at,p.created_at,o.order_number,o.payment_status,o.status order_status,o.delivery_status from public.payments p join public.orders o on o.id=p.order_id where p.method='cash_on_delivery' and p.status='pending' and o.payment_status='cash_due' and o.status not in ('completed','cancelled') and o.delivery_status in ('unassigned','assigned','preparing') order by p.created_at asc").then(result => result.rows) : null],
    ["profile", () => db.query('select display_name,staff_role,phone from public.staff_members where user_id=$1', [staff.id]).then(result => result.rows[0] || null)],
  ];

  const results = await mapWithConcurrency(requests, async ([key, run]) => {
    if (!run) return { key, value: key === "profile" ? null : [], failed: false };
    try {
      return { key, value: await run(), failed: false };
    } catch (error) {
      console.error("[staff-workspace] section unavailable:", key, error?.code || error?.name || "database_error");
      return { key, value: key === "profile" ? null : [], failed: true };
    }
  }, 2);
  const sections = Object.fromEntries(results.map(result => [result.key, result]));
  return {
    staffRole: staff.staffRole,
    capabilities,
    profile: sections.profile.value,
    orders: sections.orders.value,
    products: sections.products.value,
    payments: sections.payments.value,
    cashQueue: sections.cashQueue.value,
    sectionErrors: results.filter(result => result.failed).map(result => result.key),
  };
});

async function revokeStaffSessions(client, actorId, targetUserId, reason, previousRole = null, nextRole = null) {
  const removed = await client.query(
    'delete from neon_auth.session where "userId"=$1 returning id',
    [targetUserId],
  );
  await client.query(
    "insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'staff_access_revoked','staff_member',$2,$3)",
    [actorId, targetUserId, {
      reason,
      previousRole,
      nextRole,
      revokedSessionCount: removed.rowCount,
    }],
  );
  return removed.rowCount;
}

export const adminListStaff = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireRole(data.token, ["admin"]);
  const db = await getDb();
  const result = await db.query('select s.user_id,s.display_name,s.phone,s.staff_role,s.is_active,u.email from public.staff_members s join neon_auth."user" u on u.id=s.user_id order by s.created_at');
  return result.rows;
});

export const adminAddStaff = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const email = clean(data.email, 254).toLowerCase();
  const displayName = clean(data.displayName, 120);
  const role = clean(data.staffRole, 30);
  if (!email || !displayName || !["manager","cashier","inventory","fulfillment","catalog_editor"].includes(role)) fail("E-mail, nom et fonction valides requis.");
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const found = await client.query('select id from neon_auth."user" where lower(email)=lower($1) limit 1', [email]);
    if (!found.rowCount) fail("La personne doit d'abord créer son compte Lama Market.");
    const userId = found.rows[0].id;
    const adminRole = await client.query("select 1 from public.user_roles where user_id=$1 and role='admin' and is_active=true", [userId]);
    if (adminRole.rowCount) fail("Un compte administrateur ne peut pas être ajouté comme membre ordinaire de l'équipe.");
    const prior = await client.query("select staff_role from public.staff_members where user_id=$1", [userId]);
    await client.query(
      "insert into public.staff_members(user_id,display_name,phone,staff_role,created_by,is_active) values($1,$2,$3,$4,$5,true) on conflict(user_id) do update set display_name=excluded.display_name,phone=excluded.phone,staff_role=excluded.staff_role,is_active=true,updated_at=now()",
      [userId, displayName, clean(data.phone,40)||null, role, admin.id],
    );
    await revokeStaffSessions(client, admin.id, userId, "staff_assignment", prior.rows[0]?.staff_role ?? null, role);
    await client.query(
      "insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'staff_member_assigned','staff_member',$2,$3)",
      [admin.id, userId, { email, displayName, staffRole: role }],
    );
    await client.query("commit");
    return { ok: true, sessionsRevoked: true };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
});

export const adminUpdateStaff = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const userId = clean(data.userId, 36);
  const role = clean(data.staffRole, 30);
  if (!/^[0-9a-f-]{36}$/i.test(userId)) fail("Membre invalide.");
  if (!["manager","cashier","inventory","fulfillment","catalog_editor"].includes(role)) fail("Fonction invalide ou non disponible dans la base de production.");
  if (typeof data.isActive !== "boolean") fail("Le statut d'accès doit être précisé.");
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const membership = await client.query(
      `select s.user_id,s.staff_role,s.is_active,
        exists(select 1 from public.user_roles r where r.user_id=s.user_id and r.role='admin' and r.is_active=true) as is_admin
       from public.staff_members s where s.user_id=$1 for update`,
      [userId],
    );
    if (!membership.rowCount) fail("Employé introuvable.");
    if (userId === admin.id || membership.rows[0].is_admin) fail("Un compte administrateur ne peut pas être modifié depuis la liste des employés.");
    const previous = membership.rows[0];
    await client.query(
      "update public.staff_members set staff_role=$2,is_active=$3,updated_at=now() where user_id=$1",
      [userId, role, data.isActive],
    );
    const sessionsRevoked = await revokeStaffSessions(
      client, admin.id, userId,
      data.isActive ? "staff_assignment_changed" : "staff_access_blocked",
      previous.staff_role, role,
    );
    await client.query(
      "insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'staff_member_updated','staff_member',$2,$3)",
      [admin.id, userId, {
        previousRole: previous.staff_role,
        staffRole: role,
        wasActive: previous.is_active,
        isActive: data.isActive,
      }],
    );
    await client.query("commit");
    return { ok: true, sessionsRevoked };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
});

export const adminRemoveStaff = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const admin = await requireRole(data.token, ["admin"]);
  const userId = clean(data.userId, 36);
  if (!/^[0-9a-f-]{36}$/i.test(userId)) fail("Membre invalide.");
  const client = await (await getDb()).connect();
  try {
    await client.query("begin");
    const membership = await client.query(
      `select s.user_id,s.staff_role,
        exists(select 1 from public.user_roles r where r.user_id=s.user_id and r.role='admin' and r.is_active=true) as is_admin
       from public.staff_members s where s.user_id=$1 for update`,
      [userId],
    );
    if (!membership.rowCount) fail("Membre introuvable ou déjà retiré de l'équipe.");
    if (userId === admin.id || membership.rows[0].is_admin) fail("Un compte administrateur ne peut pas être retiré depuis la liste des employés.");
    await revokeStaffSessions(client, admin.id, userId, "staff_removed", membership.rows[0].staff_role, null);
    const removed = await client.query("delete from public.staff_members where user_id=$1 returning user_id", [userId]);
    if (!removed.rowCount) fail("Le membre n'a pas pu être retiré.");
    await client.query(
      "insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'staff_member_removed','staff_member',$2,$3)",
      [admin.id, userId, { previousRole: membership.rows[0].staff_role, accountPreserved: true }],
    );
    await client.query("commit");
    return { ok: true, accountPreserved: true };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
});


export const getCatalogPublicationWorkspace = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["catalog_editor"]);
  const db = await getDb();
  const pageValue = Math.trunc(Number(data.page) || 1);
  const page = Math.max(1, Math.min(100000, pageValue));
  const pageSize = 30;
  const query = clean(data.query, 120);
  const status = ["active","inactive"].includes(data.status) ? data.status : "all";
  const conditions = ["deleted_at is null"];
  const params = [];
  if (query) {
    params.push("%" + query + "%");
    conditions.push("(name ilike $" + params.length + " or category ilike $" + params.length + ")");
  }
  if (status !== "all") {
    params.push(status === "active");
    conditions.push("is_active=$" + params.length);
  }
  const where = conditions.join(" and ");
  const [categories, drafts, productCount, products] = await Promise.all([
    db.query("select slug,name from public.categories where is_active=true order by sort_order,name"),
    db.query("select id,payload,created_at,updated_at from public.product_drafts where created_by=$1 order by updated_at desc limit 30", [staff.id]),
    db.query("select count(*)::int total from public.products where " + where, params),
    db.query(
      "select id,name,description,category,price,old_price,is_active,image_url,updated_at from public.products where " + where +
      " order by updated_at desc,name limit $" + (params.length + 1) + " offset $" + (params.length + 2),
      [...params,pageSize,(page - 1) * pageSize],
    ),
  ]);
  return {
    categories: categories.rows,
    drafts: drafts.rows,
    products: products.rows,
    productsTotal: Number(productCount.rows[0]?.total || 0),
    productsPage: page,
    productsPageSize: pageSize,
  };
});

export const updateCatalogPublishedProduct = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["catalog_editor"]);
  const productId = clean(data.productId, 36);
  if (!/^[0-9a-f-]{36}$/i.test(productId)) fail("Produit invalide.");
  const name = clean(data.name, 180);
  const category = clean(data.category, 80);
  const description = clean(data.description, 2000);
  const price = Number(data.price);
  const oldPrice = data.oldPrice === "" || data.oldPrice == null ? null : Number(data.oldPrice);
  if (!name || !category || !Number.isFinite(price) || price < 0 || typeof data.isActive !== "boolean") {
    fail("Nom, catégorie, prix et statut de publication valides requis.");
  }
  if (oldPrice !== null && (!Number.isFinite(oldPrice) || oldPrice <= price)) {
    fail("Le prix normal doit être supérieur au prix de vente.");
  }

  const db = await getDb();
  const categoryRow = await db.query("select slug from public.categories where slug=$1 and is_active=true", [category]);
  if (!categoryRow.rowCount) fail("Sélectionnez une catégorie active.");
  const existingProduct = await db.query(
    "select id from public.products where id=$1 and deleted_at is null",
    [productId],
  );
  if (!existingProduct.rowCount) fail("Produit introuvable.");

  let importedImage = null;
  const imageId = clean(data.imageId, 50);
  const storageEndpoint = process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/, "");
  if (imageId) {
    if (!/^[0-9a-f-]{36}$/i.test(imageId)) fail("Image sélectionnée invalide.");
    if (!storageEndpoint) fail("Le stockage des photos produits n'est pas configuré.");
    const slots = await db.query(
      "select count(*)::int count,coalesce(bool_or(is_primary),false) has_primary from public.product_images where product_id=$1",
      [productId],
    );
    if (!slots.rows[0].has_primary && slots.rows[0].count >= 8) {
      fail("La galerie contient déjà huit photos.");
    }
    const storage = await import("./storage.server");
    importedImage = await storage.importOpenverseProductImage({ imageId });
    const storageKey = clean(importedImage.key, 1024);
    if (!storageKey.startsWith("products/")) fail("Fichier image produit invalide.");
  }

  const imageKey = importedImage ? clean(importedImage.key, 1024) : null;
  const sourceUrl = importedImage ? safeHttpsImageMetadata(importedImage.sourceUrl) : null;
  const licenseUrl = importedImage ? safeHttpsImageMetadata(importedImage.licenseUrl) : null;
  const creatorName = importedImage ? clean(importedImage.creatorName || importedImage.creator, 180) || null : null;
  const license = importedImage ? clean(importedImage.license, 80) || null : null;
  const imageUrl = importedImage ? storageEndpoint + "/product-images/" + imageKey : null;

  const client = await db.connect();
  try {
    await client.query("begin");
    const updated = await client.query(
      "update public.products set name=$2,description=$3,category=$4,price=$5,old_price=$6,is_active=$7,image_url=coalesce($8,image_url),updated_at=now() where id=$1 and deleted_at is null returning id",
      [productId,name,description || null,category,price,oldPrice,data.isActive,imageUrl],
    );
    if (!updated.rowCount) fail("Produit introuvable.");

    if (importedImage) {
      const primary = await client.query(
        "select id from public.product_images where product_id=$1 and is_primary=true order by created_at desc limit 1 for update",
        [productId],
      );
      if (primary.rowCount) {
        await client.query(
          "update public.product_images set storage_key=$2,alt_text=$3,source_url=$4,creator_name=$5,license=$6,license_url=$7 where id=$1",
          [primary.rows[0].id,imageKey,name,sourceUrl,creatorName,license,licenseUrl],
        );
      } else {
        const count = await client.query(
          "select count(*)::int count from public.product_images where product_id=$1",
          [productId],
        );
        if (count.rows[0].count >= 8) fail("La galerie contient déjà huit photos.");
        await client.query(
          "insert into public.product_images(product_id,storage_key,alt_text,is_primary,sort_order,source_url,creator_name,license,license_url) values($1,$2,$3,true,0,$4,$5,$6,$7)",
          [productId,imageKey,name,sourceUrl,creatorName,license,licenseUrl],
        );
      }
      await client.query(
        "insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'catalog_product_image_updated','product',$2,$3)",
        [staff.id,productId,{storageKey:imageKey,creatorName,license,sourceUrl,licenseUrl}],
      );
    }

    await client.query(
      "insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'catalog_product_updated','product',$2,$3)",
      [staff.id,productId,{name,category,price,oldPrice,isActive:data.isActive,imageChanged:Boolean(importedImage)}],
    );
    await client.query("commit");
    return { ok: true, imageUpdated: Boolean(importedImage) };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
});

export const saveCatalogProductDraft = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["catalog_editor"]);
  const input = data.payload && typeof data.payload === "object" ? data.payload : {};
  const payload = {
    name: clean(input.name, 180),
    category: clean(input.category, 80),
    description: clean(input.description, 2000),
    price: clean(input.price, 40),
    oldPrice: clean(input.oldPrice, 40),
    stock: clean(input.stock, 20),
    lowStockThreshold: clean(input.lowStockThreshold, 20),
    sku: clean(input.sku, 80),
    imageUrl: clean(input.imageUrl, 2000),
    imageKey: clean(input.imageKey, 1024),
    imageAttribution: clean(input.imageAttribution, 600),
    imageSourceUrl: clean(input.imageSourceUrl, 2000),
    imageCreator: clean(input.imageCreator, 180),
    imageLicense: clean(input.imageLicense, 80),
    imageLicenseUrl: clean(input.imageLicenseUrl, 2000),
  };
  if (payload.imageKey && !payload.imageKey.startsWith("products/")) fail("Fichier image produit invalide.");
  const db = await getDb();
  const draftId = clean(data.draftId, 40);
  if (draftId) {
    if (!/^[0-9a-f-]{36}$/i.test(draftId)) fail("Brouillon invalide.");
    const updated = await db.query(
      "update public.product_drafts set payload=$3,updated_at=now() where id=$1 and created_by=$2 returning id",
      [draftId, staff.id, payload],
    );
    if (!updated.rowCount) fail("Brouillon introuvable ou accès refusé.", 404);
    return { id: updated.rows[0].id };
  }
  const inserted = await db.query(
    "insert into public.product_drafts(created_by,payload) values($1,$2) returning id",
    [staff.id, payload],
  );
  return { id: inserted.rows[0].id };
});

export const deleteCatalogProductDraft = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["catalog_editor"]);
  const draftId = clean(data.draftId, 40);
  if (!/^[0-9a-f-]{36}$/i.test(draftId)) fail("Brouillon invalide.");
  const deleted = await (await getDb()).query(
    "delete from public.product_drafts where id=$1 and created_by=$2 returning id",
    [draftId, staff.id],
  );
  if (!deleted.rowCount) fail("Brouillon introuvable ou accès refusé.", 404);
  return { ok: true };
});

export const publishCatalogProductDraft = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["catalog_editor"]);
  const draftId = clean(data.draftId, 40);
  if (!/^[0-9a-f-]{36}$/i.test(draftId)) fail("Brouillon invalide.");
  const client = await (await getDb()).connect();
  try {
    await client.query("begin");
    const found = await client.query(
      "select payload from public.product_drafts where id=$1 and created_by=$2 for update",
      [draftId, staff.id],
    );
    if (!found.rowCount) fail("Brouillon introuvable ou accès refusé.", 404);
    const payload = found.rows[0].payload || {};
    const name = clean(payload.name, 180);
    const category = clean(payload.category, 80);
    const price = Number(payload.price);
    const stock = 0;
    const oldPrice = payload.oldPrice === "" || payload.oldPrice == null ? null : Number(payload.oldPrice);
    if (!name || !category || !Number.isFinite(price) || price < 0 || !Number.isInteger(stock) || stock < 0) {
      fail("Nom, catégorie, prix et stock valides requis.");
    }
    if (oldPrice !== null && (!Number.isFinite(oldPrice) || oldPrice <= price)) {
      fail("Le prix normal doit être supérieur au prix de vente.");
    }
    const imageKey = clean(payload.imageKey, 1024);
    if (!imageKey.startsWith("products/")) fail("Importez une photo autorisée avant de publier.");
    const endpoint = process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/, "");
    if (!endpoint) fail("Le stockage des photos produits n'est pas configuré.");
    const imageUrl = endpoint + "/product-images/" + imageKey;
    const categoryRow = await client.query(
      "select slug from public.categories where slug=$1 and is_active=true",
      [category],
    );
    if (!categoryRow.rowCount) fail("Sélectionnez une catégorie active.");
    const discountEndsAt = payload.discountEndsAt ? new Date(payload.discountEndsAt) : null;
    if (discountEndsAt && Number.isNaN(discountEndsAt.getTime())) fail("Date promotionnelle invalide.");
    const inserted = await client.query(
      "insert into public.products(name,description,category,price,old_price,discount_ends_at,stock,image_url,is_active,sku,low_stock_threshold,sort_order) values($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10,0) returning id",
      [
        name, clean(payload.description, 2000) || null, category, price, oldPrice, discountEndsAt,
        stock, imageUrl, clean(payload.sku, 80) || null, 5,
      ],
    );
    const productId = inserted.rows[0].id;
    if (stock > 0) {
      await client.query(
        "insert into public.stock_movements(product_id,quantity_delta,movement_type,note,created_by) values($1,$2,'initial','Stock initial',$3)",
        [productId, stock, staff.id],
      );
    }
    const sourceUrl = safeHttpsImageMetadata(payload.imageSourceUrl);
    const licenseUrl = safeHttpsImageMetadata(payload.imageLicenseUrl);
    const attribution = clean(payload.imageAttribution, 600);
    await client.query(
      "insert into public.product_images(product_id,storage_key,alt_text,is_primary,source_url,creator_name,license,license_url) values($1,$2,$3,true,$4,$5,$6,$7)",
      [
        productId, imageKey, name, sourceUrl,
        clean(payload.imageCreator, 180) || null, clean(payload.imageLicense, 80) || null, licenseUrl,
      ],
    );
    await client.query("delete from public.product_drafts where id=$1 and created_by=$2", [draftId, staff.id]);
    await client.query("commit");
    return { id: productId };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
});

export const staffUpdateOrderStatus = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["admin","manager","fulfillment"]);
  const allowed = ["confirmed","preparing","ready_for_delivery"];
  if (!allowed.includes(data.status)) fail("Statut de commande invalide.");
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const order = await client.query("select id,customer_id,status from public.orders where id=$1 for update", [data.orderId]);
    if (!order.rowCount) fail("Commande introuvable.");
    const transitions = { confirmed:["preparing"], preparing:["ready_for_delivery"], ready_for_delivery:[] };
    if (!(transitions[order.rows[0].status] || []).includes(data.status)) fail("Cette étape a déjà été traitée ou n'est pas autorisée.");
    await client.query("update public.orders set status=$2,updated_at=now() where id=$1", [data.orderId,data.status]);
    await client.query("insert into public.order_status_history(order_id,previous_status,new_status,note,actor_id) values($1,$2,$3,$4,$5)", [data.orderId,order.rows[0].status,data.status,clean(data.note,300)||"Mise à jour par l'équipe boutique",staff.id]);
    await client.query("insert into public.notifications(user_id,type,title,message,data) values($1,'order_update','Mise à jour de commande',$2,$3)", [order.rows[0].customer_id,"Votre commande est maintenant : "+data.status,{orderId:data.orderId}]);
    await client.query("commit");
    return { ok: true };
  } catch (error) { await client.query("rollback"); throw error; } finally { client.release(); }
});

export const staffListStockMovements = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  await requireStoreStaff(data.token, ["admin","manager","inventory"]);
  const productId = clean(data.productId, 80);
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(data.limit) || 50)));
  const result = await (await getDb()).query(
    `select sm.id,sm.product_id,p.name product_name,p.sku,sm.quantity_delta,
      sm.movement_type,sm.reference_type,sm.reference_id,sm.note,sm.created_at,
      coalesce(u.name,'Équipe') actor_name
     from public.stock_movements sm
     join public.products p on p.id=sm.product_id
     left join neon_auth."user" u on u.id=sm.created_by
     where ($1='' or sm.product_id::text=$1)
     order by sm.created_at desc limit $2`,
    [productId, limit],
  );
  return result.rows;
});

export const staffAdjustStock = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["admin","manager","inventory"]);
  const delta = Math.trunc(Number(data.delta));
  if (!Number.isInteger(delta) || delta === 0) fail("Saisissez une quantité entière non nulle.");
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const updated = await client.query("update public.products set stock=stock+$2,updated_at=now() where id=$1 and stock+$2>=0 and deleted_at is null returning stock", [data.productId,delta]);
    if (!updated.rowCount) fail("Produit introuvable ou stock négatif interdit.");
    await client.query("insert into public.stock_movements(product_id,quantity_delta,movement_type,note,created_by) values($1,$2,'adjustment',$3,$4)", [data.productId,delta,clean(data.note,300)||"Mouvement saisi par l'équipe",staff.id]);
    await client.query("commit");
    return { stock: updated.rows[0].stock };
  } catch (error) { await client.query("rollback"); throw error; } finally { client.release(); }
});

export const staffUpdateStockThreshold = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["admin","manager","inventory"]);
  const productId = clean(data.productId, 36);
  const threshold = Number(data.threshold);
  if (!/^[0-9a-f-]{36}$/i.test(productId)) fail("Produit invalide.");
  if (!Number.isSafeInteger(threshold) || threshold < 0 || threshold > 1000000) {
    fail("Le seuil doit être un nombre entier positif ou nul.");
  }
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const updated = await client.query(
      "update public.products set low_stock_threshold=$2,updated_at=now() where id=$1 and deleted_at is null returning id,low_stock_threshold",
      [productId,threshold],
    );
    if (!updated.rowCount) fail("Produit introuvable.");
    await client.query(
      "insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'stock_alert_threshold_updated','product',$2,$3)",
      [staff.id,productId,{lowStockThreshold:threshold}],
    );
    await client.query("commit");
    return { productId, threshold: updated.rows[0].low_stock_threshold };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
});

export const staffCollectCashPayment = createServerFn({ method: "POST" }).validator((data) => data).handler(async ({ data }) => {
  const staff = await requireStoreStaff(data.token, ["admin","manager","cashier"]);
  const paymentId = clean(data.paymentId, 36);
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) fail("Paiement invalide.");
  const db = await getDb();
  const client = await db.connect();
  try {
    await client.query("begin");
    const found = await client.query(
      "select p.id,p.order_id,p.method,p.amount,p.status,o.order_number,o.payment_status,o.status order_status,o.delivery_status " +
      "from public.payments p join public.orders o on o.id=p.order_id where p.id=$1 for update of p,o",
      [paymentId],
    );
    if (!found.rowCount) fail("Paiement introuvable.");
    const payment = found.rows[0];
    if (payment.method !== "cash_on_delivery" || payment.status !== "pending" || payment.payment_status !== "cash_due") {
      fail("Ce paiement n'est pas un encaissement en espèces à traiter.");
    }
    if (["completed","cancelled"].includes(payment.order_status) ||
        !["unassigned","assigned","preparing"].includes(payment.delivery_status)) {
      fail("Cette commande n'est plus dans le circuit d'encaissement de la boutique.");
    }
    await client.query(
      "update public.payments set status='cash_collected',paid_at=now(),updated_at=now() where id=$1",
      [payment.id],
    );
    await client.query(
      "update public.orders set payment_status='cash_collected',updated_at=now() where id=$1",
      [payment.order_id],
    );
    await client.query(
      "insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'cash_payment_collected','payment',$2,$3)",
      [staff.id,payment.id,{orderId:payment.order_id,orderNumber:payment.order_number,amount:payment.amount,method:payment.method}],
    );
    await client.query("commit");
    return { ok: true, paymentId: payment.id, orderNumber: payment.order_number, amount: payment.amount };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
});


// Resolve the correct workspace after authentication using server-verified roles.
export const getMyAccessContext = createServerFn({ method: "GET" }).validator((data) => data).handler(async ({ data }) => {
  const user = await requireUser(data.token);
  const db = await getDb();
  const identity = await db.query(
    `select u.email,
      coalesce((select array_agg(role) from public.user_roles where user_id=u.id and is_active=true), ARRAY[]::text[]) roles,
      (select staff_role from public.staff_members where user_id=u.id and is_active=true limit 1) staff_role,
      exists(select 1 from public.courier_profiles where user_id=u.id and is_active=true) courier_active
     from neon_auth."user" u where u.id=$1`,
    [user.id],
  );
  if (!identity.rowCount) fail("Compte utilisateur introuvable.", 404);
  const account = identity.rows[0];
  const roles = new Set(account.roles || []);
  const adminEmail = process.env.LAMA_MARKET_ADMIN_EMAIL?.trim().toLowerCase();
  if (account.email && adminEmail && account.email.toLowerCase() === adminEmail && !roles.has("admin")) {
    await db.query(
      `insert into public.user_roles(user_id,role,is_active) values($1,'admin',true)
       on conflict(user_id,role) do update set is_active=true
       where public.user_roles.is_active IS DISTINCT FROM true`,
      [user.id],
    );
    roles.add("admin");
  }
  if (roles.has("admin")) return { destination: "/admin", primaryRole: "admin" };
  if (account.staff_role) return { destination: "/equipe", primaryRole: account.staff_role };
  if (account.courier_active && roles.has("courier")) return { destination: "/livreur", primaryRole: "courier" };
  if (!roles.has("customer")) {
    await db.query(
      "insert into public.user_roles(user_id,role,is_active) values($1,'customer',true) on conflict(user_id,role) do update set is_active=true",
      [user.id],
    );
  }
  return { destination: "/", primaryRole: "customer" };
});

function slugifyCategory(value) {
  return clean(value,100).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,80);
}
async function couponDiscount(q, codeValue, customerId, subtotal, lock=false) {
  const code=clean(codeValue,64).toUpperCase();
  if(!code) return {coupon:null,discount:0};
  const result=await q.query(`select id,code,discount_type,discount_value,minimum_order,max_uses from public.coupons
    where upper(code)=upper($1) and is_active=true and (starts_at is null or starts_at<=now()) and (ends_at is null or ends_at>now()) ${lock?"for update":""}`,[code]);
  if(!result.rowCount) fail("Ce code promotionnel est invalide ou expiré.");
  const coupon=result.rows[0];
  if(subtotal<Number(coupon.minimum_order)) fail("Le montant minimum pour ce code promotionnel n'est pas atteint.");
  const [uses,mine]=await Promise.all([
    q.query("select count(*)::int count from public.coupon_redemptions where coupon_id=$1",[coupon.id]),
    q.query("select count(*)::int count from public.coupon_redemptions where coupon_id=$1 and customer_id=$2",[coupon.id,customerId]),
  ]);
  if(coupon.max_uses!==null && uses.rows[0].count>=coupon.max_uses) fail("Ce code promotionnel a atteint sa limite.");
  if(mine.rows[0].count>0) fail("Ce code promotionnel a déjà été utilisé sur votre compte.");
  const raw=coupon.discount_type==="percent"?subtotal*Number(coupon.discount_value)/100:Number(coupon.discount_value);
  return {coupon,discount:Math.min(subtotal,Math.max(0,Math.round(raw*100)/100))};
}

export const getMyAddresses=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  const user=await requireUser(data.token);
  const r=await (await getDb()).query("select id,recipient_name,phone,address_line,department,city,area,landmark,delivery_instructions,is_default from public.addresses where user_id=$1 order by is_default desc,updated_at desc",[user.id]);
  return r.rows;
});
export const saveMyAddress=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const user=await requireUser(data.token), db=await getDb();
  const fields=[clean(data.recipientName,160),clean(data.phone,40),clean(data.addressLine,250),clean(data.department,100)||null,clean(data.city,100),clean(data.area,100)||null,clean(data.landmark,180)||null,clean(data.instructions,500)||null];
  if(!fields[0]||!fields[1]||!fields[2]||!fields[4]) fail("Nom, téléphone, adresse et ville sont obligatoires.");
  const client=await db.connect();
  try {
    await client.query("begin");
    if(data.addressId){
      const own=await client.query("select id from public.addresses where id=$1 and user_id=$2 for update",[data.addressId,user.id]);
      if(!own.rowCount) fail("Adresse introuvable.");
    }
    const count=await client.query("select count(*)::int count from public.addresses where user_id=$1",[user.id]);
    const makeDefault=data.isDefault===true||count.rows[0].count===0;
    if(makeDefault) await client.query("update public.addresses set is_default=false,updated_at=now() where user_id=$1",[user.id]);
    let saved;
    if(data.addressId) saved=await client.query("update public.addresses set recipient_name=$3,phone=$4,address_line=$5,department=$6,city=$7,area=$8,landmark=$9,delivery_instructions=$10,is_default=$11,updated_at=now() where id=$2 and user_id=$1 returning id",[user.id,data.addressId,...fields,makeDefault]);
    else saved=await client.query("insert into public.addresses(user_id,recipient_name,phone,address_line,department,city,area,landmark,delivery_instructions,is_default) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id",[user.id,...fields,makeDefault]);
    await client.query("commit");
    return {id:saved.rows[0].id,isDefault:makeDefault};
  } catch(e){await client.query("rollback");throw e;} finally{client.release();}
});
export const deleteMyAddress=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const user=await requireUser(data.token),client=await (await getDb()).connect();
  try{
    await client.query("begin");
    const removed=await client.query("delete from public.addresses where id=$1 and user_id=$2 returning is_default",[data.addressId,user.id]);
    if(!removed.rowCount) fail("Adresse introuvable.");
    if(removed.rows[0].is_default) await client.query("update public.addresses set is_default=true,updated_at=now() where id=(select id from public.addresses where user_id=$1 order by updated_at desc limit 1)",[user.id]);
    await client.query("commit");return {ok:true};
  }catch(e){await client.query("rollback");throw e;}finally{client.release();}
});
export const getCheckoutQuote=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const user=await ensureCustomer(data.token),db=await getDb();
  const cart=await db.query("select ci.quantity,case when p.old_price is not null and p.discount_ends_at is not null and p.discount_ends_at<=now() then p.old_price else p.price end price,p.stock,p.name from public.carts c join public.cart_items ci on ci.cart_id=c.id join public.products p on p.id=ci.product_id where c.user_id=$1 and c.status='active' and p.is_active=true and p.deleted_at is null",[user.id]);
  if(!cart.rowCount) fail("Votre panier est vide.");
  let subtotal=0;for(const item of cart.rows){if(Number(item.stock)<Number(item.quantity))fail("Stock insuffisant pour : "+item.name);subtotal+=Number(item.price)*Number(item.quantity);}
  let deliveryFee=null;
  if(clean(data.city,100)){
    const z=await db.query("select r.fee,r.free_from from public.delivery_zones z join public.delivery_rates r on r.zone_id=z.id and r.is_active=true where z.is_active=true and lower(z.city)=lower($1) and (z.area is null or lower(z.area)=lower($2)) order by (z.area is not null) desc limit 1",[clean(data.city,100),clean(data.area,100)]);
    if(z.rowCount) deliveryFee=z.rows[0].free_from!==null&&subtotal>=Number(z.rows[0].free_from)?0:Number(z.rows[0].fee);
  }
  const promo=await couponDiscount(db,data.couponCode,user.id,subtotal,false);
  return {subtotal:Number(subtotal.toFixed(2)),deliveryFee,discount:promo.discount,total:deliveryFee===null?null:Number((subtotal+deliveryFee-promo.discount).toFixed(2)),couponCode:promo.coupon?.code??null};
});
export const adminListCategories=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  return (await getDb()).query("select c.slug,c.name,c.description,c.image_url,c.sort_order,c.is_active,count(p.id)::int product_count from public.categories c left join public.products p on p.category=c.slug and p.deleted_at is null group by c.slug order by c.sort_order,c.name").then(r=>r.rows);
});
export const adminUpsertCategory=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const name=clean(data.name,100),slug=slugifyCategory(data.slug||name);
  if(!name||!slug) fail("Nom et identifiant de catégorie requis.");
  const args=[slug,name,clean(data.description,500)||null,clean(data.imageUrl,1000)||null,Math.trunc(Number(data.sortOrder)||0),data.isActive!==false];
  const db=await getDb();
  if(data.originalSlug){
    const r=await db.query("update public.categories set slug=$2,name=$3,description=$4,image_url=$5,sort_order=$6,is_active=$7,updated_at=now() where slug=$1 returning slug",[clean(data.originalSlug,80),...args]);
    if(!r.rowCount) fail("Catégorie introuvable.");return {slug:r.rows[0].slug};
  }
  const r=await db.query("insert into public.categories(slug,name,description,image_url,sort_order,is_active) values($1,$2,$3,$4,$5,$6) returning slug",args);
  return {slug:r.rows[0].slug};
});
export const adminArchiveCategory=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);const db=await getDb();
  const used=await db.query("select count(*)::int count from public.products where category=$1 and is_active=true and deleted_at is null",[clean(data.slug,80)]);
  if(used.rows[0].count>0) fail("Masquez ou déplacez d'abord les produits actifs de cette catégorie.");
  const r=await db.query("update public.categories set is_active=false,updated_at=now() where slug=$1 returning slug",[clean(data.slug,80)]);
  if(!r.rowCount) fail("Catégorie introuvable.");return {ok:true};
});
export const adminListCustomers=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const r=await (await getDb()).query(`select u.id,u.name,u.email,cp.phone,cp.preferred_name,count(o.id)::int order_count,
    coalesce(sum(o.total) filter(where o.payment_status in ('paid','cash_collected')),0)::numeric(12,2) total_paid,max(o.created_at) last_order_at
    from neon_auth."user" u join public.user_roles ur on ur.user_id=u.id and ur.role='customer' and ur.is_active=true
    left join public.customer_profiles cp on cp.user_id=u.id left join public.orders o on o.customer_id=u.id
    group by u.id,u.name,u.email,cp.phone,cp.preferred_name order by last_order_at desc nulls last,u.name limit 250`);
  return r.rows;
});
export const adminListCoupons=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const r=await (await getDb()).query("select c.id,c.code,c.discount_type,c.discount_value,c.minimum_order,c.max_uses,c.starts_at,c.ends_at,c.is_active,count(r.id)::int redeemed from public.coupons c left join public.coupon_redemptions r on r.coupon_id=c.id group by c.id order by c.created_at desc");
  return r.rows;
});
export const adminUpsertCoupon=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);const db=await getDb();
  const code=clean(data.code,64).toUpperCase().replace(/\s+/g,"");
  const type=data.discountType==="percent"?"percent":"fixed",value=Number(data.discountValue),minimum=Math.max(0,Number(data.minimumOrder)||0);
  const max=data.maxUses===""||data.maxUses==null?null:Math.max(1,Math.floor(Number(data.maxUses)));
  if(!/^[A-Z0-9_-]{3,64}$/.test(code)||!Number.isFinite(value)||value<=0||(type==="percent"&&value>100)) fail("Code ou remise invalide.");
  const start=data.startsAt?new Date(data.startsAt):null,end=data.endsAt?new Date(data.endsAt):null;
  if((start&&Number.isNaN(start.getTime()))||(end&&Number.isNaN(end.getTime()))||(start&&end&&end<=start)) fail("Période promotionnelle invalide.");
  const args=[code,type,value,minimum,max,start,end,data.isActive!==false];
  if(data.couponId){const r=await db.query("update public.coupons set code=$2,discount_type=$3,discount_value=$4,minimum_order=$5,max_uses=$6,starts_at=$7,ends_at=$8,is_active=$9,updated_at=now() where id=$1 returning id",[data.couponId,...args]);if(!r.rowCount)fail("Code introuvable.");return {id:r.rows[0].id};}
  const r=await db.query("insert into public.coupons(code,discount_type,discount_value,minimum_order,max_uses,starts_at,ends_at,is_active) values($1,$2,$3,$4,$5,$6,$7,$8) returning id",args);return {id:r.rows[0].id};
});
export const adminArchiveCoupon=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);const r=await (await getDb()).query("update public.coupons set is_active=false,updated_at=now() where id=$1 returning id",[data.couponId]);if(!r.rowCount)fail("Code introuvable.");return {ok:true};
});

export const adminAddProductImage=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const key=clean(data.storageKey,1024);if(!key.startsWith("products/"))fail("Fichier image produit invalide.");
  const db=await getDb(),client=await db.connect();
  try{
    await client.query("begin");
    const p=await client.query("select id from public.products where id=$1 and deleted_at is null for update",[data.productId]);
    if(!p.rowCount)fail("Produit introuvable.");
    const count=await client.query("select count(*)::int count from public.product_images where product_id=$1",[data.productId]);
    if(count.rows[0].count>=8)fail("Maximum de 8 images par produit.");
    const primary=data.isPrimary===true||count.rows[0].count===0;
    if(primary)await client.query("update public.product_images set is_primary=false where product_id=$1",[data.productId]);
    const r=await client.query("insert into public.product_images(product_id,storage_key,alt_text,is_primary,sort_order) values($1,$2,$3,$4,$5) returning id",[data.productId,key,clean(data.altText,180)||null,primary,Math.max(0,Math.trunc(Number(data.sortOrder)||0))]);
    const endpoint=process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/,"");
    if(primary&&endpoint)await client.query("update public.products set image_url=$2,updated_at=now() where id=$1",[data.productId,`${endpoint}/product-images/${key}`]);
    await client.query("commit");return {id:r.rows[0].id,primary};
  }catch(e){await client.query("rollback");throw e;}finally{client.release();}
});
export const adminSetPrimaryProductImage=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);const db=await getDb(),client=await db.connect();
  try{
    await client.query("begin");
    const r=await client.query("select product_id,storage_key from public.product_images where id=$1 for update",[data.imageId]);if(!r.rowCount)fail("Image introuvable.");
    await client.query("update public.product_images set is_primary=false where product_id=$1",[r.rows[0].product_id]);
    await client.query("update public.product_images set is_primary=true where id=$1",[data.imageId]);
    const endpoint=process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/,"");
    if(endpoint)await client.query("update public.products set image_url=$2,updated_at=now() where id=$1",[r.rows[0].product_id,`${endpoint}/product-images/${r.rows[0].storage_key}`]);
    await client.query("commit");return {ok:true};
  }catch(e){await client.query("rollback");throw e;}finally{client.release();}
});
export const adminDeleteProductImage=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);const db=await getDb(),client=await db.connect();
  try{
    await client.query("begin");
    const r=await client.query("select product_id,is_primary from public.product_images where id=$1 for update",[data.imageId]);if(!r.rowCount)fail("Image introuvable.");
    await client.query("delete from public.product_images where id=$1",[data.imageId]);
    if(r.rows[0].is_primary){
      const next=await client.query("select id,storage_key from public.product_images where product_id=$1 order by sort_order,created_at limit 1",[r.rows[0].product_id]);
      const endpoint=process.env.AWS_ENDPOINT_URL_S3?.replace(/\/$/,"");
      if(next.rowCount){
        await client.query("update public.product_images set is_primary=true where id=$1",[next.rows[0].id]);
        if(endpoint)await client.query("update public.products set image_url=$2,updated_at=now() where id=$1",[r.rows[0].product_id,`${endpoint}/product-images/${next.rows[0].storage_key}`]);
      }else await client.query("update public.products set image_url=null,updated_at=now() where id=$1",[r.rows[0].product_id]);
    }
    await client.query("commit");return {ok:true};
  }catch(e){await client.query("rollback");throw e;}finally{client.release();}
});

export const adminGetProductStockHistory=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const r=await (await getDb()).query("select sm.id,sm.quantity_delta,sm.movement_type,sm.reference_type,sm.reference_id,sm.note,sm.created_at,u.name actor_name from public.stock_movements sm left join neon_auth.\"user\" u on u.id=sm.created_by where sm.product_id=$1 order by sm.created_at desc limit 100",[data.productId]);
  return r.rows;
});

async function releaseExpiredStockReservations(db, actorId=null) {
  const client=await db.connect();
  try{
    await client.query("begin");
    const rows=await client.query(`select sr.id reservation_id,sr.product_id,sr.quantity,oi.order_id,o.customer_id,o.order_number,o.status previous_status
      from public.stock_reservations sr join public.order_items oi on oi.id=sr.order_item_id join public.orders o on o.id=oi.order_id
      where sr.status='reserved' and sr.expires_at<=now() and o.status in ('pending','confirmed') and o.delivery_status='unassigned' and o.payment_status not in ('paid','cash_collected','refunded','partially_refunded')
      for update of sr,o skip locked`);
    for(const row of rows.rows){
      await client.query("update public.products set stock=stock+$2,updated_at=now() where id=$1",[row.product_id,row.quantity]);
      await client.query("update public.stock_reservations set status='expired',released_at=now() where id=$1",[row.reservation_id]);
      await client.query("insert into public.stock_movements(product_id,quantity_delta,movement_type,reference_type,reference_id,note,created_by) values($1,$2,'reservation_release','order',$3,'Libération après expiration de la réservation',$4)",[row.product_id,row.quantity,row.order_id,actorId]);
      const cancelled=await client.query("update public.orders set status='cancelled',payment_status=case when payment_status in ('cash_due','unpaid') then 'unpaid' when payment_status='pending' then 'failed' else payment_status end,delivery_status='failed',cancelled_at=now(),updated_at=now() where id=$1 and status in ('pending','confirmed')",[row.order_id]);
      if(cancelled.rowCount){
        await client.query("update public.deliveries set status='failed',failure_reason='Réservation de stock expirée',updated_at=now() where order_id=$1 and status='unassigned'",[row.order_id]);
        await client.query("update public.payments set status='cancelled',updated_at=now() where order_id=$1 and status='pending'",[row.order_id]);
        await client.query("insert into public.order_status_history(order_id,previous_status,new_status,note,actor_id) values($1,$2,'cancelled','Expiration de la réservation de stock',$3)",[row.order_id,row.previous_status,actorId]);
        await client.query("insert into public.notifications(user_id,type,title,message,data) values($1,'order_cancelled','Commande annulée','Votre commande a été annulée car la réservation de stock a expiré.',$2)",[row.customer_id,{orderNumber:row.order_number}]);
      }
    }
    await client.query("commit");return rows.rowCount;
  }catch(e){await client.query("rollback");throw e;}finally{client.release();}
}
export const adminReleaseExpiredReservations=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const admin=await requireRole(data.token,["admin"]);
  return {released:await releaseExpiredStockReservations(await getDb(),admin.id)};
});

export const getDeliveryProofUploadUrl=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const courier=await requireRole(data.token,["courier"]);
  const assigned=await (await getDb()).query("select id from public.deliveries where id=$1 and courier_id=$2",[data.deliveryId,courier.id]);
  if(!assigned.rowCount)fail("Cette livraison ne vous est pas attribuée.",403);
  const storage=await import("./storage.server");
  return storage.createDeliveryProofUpload({contentType:data.contentType,size:Number(data.size)});
});
export const getDeliveryProofDownloadUrl=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const user=await requireUser(data.token),db=await getDb();
  const roles=await db.query("select role from public.user_roles where user_id=$1 and is_active=true",[user.id]);
  const admin=roles.rows.some(row=>row.role==="admin");
  const delivery=await db.query("select courier_id,proof_url from public.deliveries where id=$1",[data.deliveryId]);
  if(!delivery.rowCount)fail("Livraison introuvable.");
  const key=clean(data.storageKey,1024);
  if(!key.startsWith("delivery-proofs/")||delivery.rows[0].proof_url!==key)fail("Preuve de livraison invalide.",404);
  if(!admin&&delivery.rows[0].courier_id!==user.id)fail("Accès à cette preuve de livraison refusé.",403);
  const storage=await import("./storage.server");
  return {url:await storage.createDeliveryProofDownload({key})};
});

export const adminListDeliveryZones=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const result=await (await getDb()).query(`select z.id,z.name,z.department,z.city,z.area,z.is_active,z.estimated_min_days,z.estimated_max_days,
    r.id rate_id,r.fee,r.free_from,r.is_active rate_is_active
    from public.delivery_zones z left join lateral
      (select id,fee,free_from,is_active from public.delivery_rates where zone_id=z.id order by updated_at desc,created_at desc limit 1) r on true
    order by z.city,z.area nulls first,z.name`);
  return result.rows;
});

export const adminUpdateDeliveryZone=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const name=clean(data.name,100),city=clean(data.city,100),fee=Number(data.fee);
  if(!name||!city||!Number.isFinite(fee)||fee<0)fail("Nom, ville et tarif valides requis.");
  const minDays=Math.max(0,Math.floor(Number(data.minDays)||0));
  const maxDays=Math.max(1,Math.floor(Number(data.maxDays)||1));
  if(maxDays<minDays)fail("Le délai maximum doit être supérieur au délai minimum.");
  const client=await (await getDb()).connect();
  try{
    await client.query("begin");
    const zone=await client.query("update public.delivery_zones set name=$2,department=$3,city=$4,area=$5,estimated_min_days=$6,estimated_max_days=$7,is_active=$8,updated_at=now() where id=$1 returning id",[data.zoneId,name,clean(data.department,100)||null,city,clean(data.area,100)||null,minDays,maxDays,data.isActive!==false]);
    if(!zone.rowCount)fail("Zone de livraison introuvable.");
    const rate=await client.query("select id from public.delivery_rates where zone_id=$1 order by updated_at desc,created_at desc limit 1 for update",[data.zoneId]);
    if(rate.rowCount)await client.query("update public.delivery_rates set fee=$2,free_from=$3,is_active=$4,updated_at=now() where id=$1",[rate.rows[0].id,fee,data.freeFrom===""||data.freeFrom==null?null:Number(data.freeFrom),data.isActive!==false]);
    else await client.query("insert into public.delivery_rates(zone_id,fee,free_from,is_active) values($1,$2,$3,$4)",[data.zoneId,fee,data.freeFrom===""||data.freeFrom==null?null:Number(data.freeFrom),data.isActive!==false]);
    await client.query("commit");return {ok:true};
  }catch(error){await client.query("rollback");throw error;}finally{client.release();}
});

export const adminArchiveDeliveryZone=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const client=await (await getDb()).connect();
  try{
    await client.query("begin");
    const r=await client.query("update public.delivery_zones set is_active=false,updated_at=now() where id=$1 returning id",[data.zoneId]);
    if(!r.rowCount)fail("Zone de livraison introuvable.");
    await client.query("update public.delivery_rates set is_active=false,updated_at=now() where zone_id=$1",[data.zoneId]);
    await client.query("commit");return {ok:true};
  }catch(error){await client.query("rollback");throw error;}finally{client.release();}
});


export const getPaymentOptions=createServerFn({method:"GET"}).handler(async()=>{
  return { provider: null, cash_on_delivery: true, moncash: false, natcash: false, email_notifications: Boolean(process.env.RESEND_API_KEY && process.env.LAMA_MARKET_FROM_EMAIL) };
});

export const startOrderPayment=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const user=await requireUser(data.token);
  fail("Les paiements en ligne ne sont pas activés. Le paiement à la livraison reste disponible.");
});

export const refreshOrderPayment=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const user=await requireUser(data.token);
  const result=await (await getDb()).query("select payment_status from public.orders where id=$1 and customer_id=$2",[data.orderId,user.id]);
  if(!result.rowCount) fail("Commande introuvable.");
  return {status:result.rows[0].payment_status==="paid"||result.rows[0].payment_status==="cash_collected"?"completed":result.rows[0].payment_status==="failed"?"failed":"pending"};
});


export const getMyNotificationPreferences=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  const user=await requireUser(data.token),db=await getDb();
  await db.query("insert into public.notification_preferences(user_id) values($1) on conflict(user_id) do nothing",[user.id]);
  const result=await db.query("select email_enabled,sms_enabled from public.notification_preferences where user_id=$1",[user.id]);
  return result.rows[0]||{email_enabled:true,sms_enabled:false};
});

export const updateMyNotificationPreferences=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const user=await requireUser(data.token);
  const result=await (await getDb()).query(
    "insert into public.notification_preferences(user_id,email_enabled,sms_enabled,updated_at) values($1,$2,false,now()) on conflict(user_id) do update set email_enabled=excluded.email_enabled,updated_at=now() returning email_enabled,sms_enabled",
    [user.id,data.emailEnabled!==false],
  );
  return result.rows[0];
});

export const adminListPayments=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const result=await (await getDb()).query(
    `select p.id,p.order_id,p.method,p.provider,p.amount,p.currency,p.status,p.external_reference,p.paid_at,p.created_at,
      o.order_number,o.payment_status,o.status order_status,u.name customer_name,u.email,
      coalesce((select json_agg(json_build_object('id',r.id,'amount',r.amount,'status',r.status,'reason',r.reason,'externalReference',r.external_reference,'proofStorageKey',r.proof_storage_key,'createdAt',r.created_at,'processedAt',r.processed_at) order by r.created_at desc) from public.payment_refunds r where r.payment_id=p.id),'[]') refunds,
      coalesce((select sum(r.amount) from public.payment_refunds r where r.payment_id=p.id and r.status='completed'),0)::numeric(12,2) refunded_total
     from public.payments p join public.orders o on o.id=p.order_id
     join neon_auth."user" u on u.id=o.customer_id
     order by p.created_at desc limit 200`,
  );
  return result.rows;
});

export const adminCreateRefund=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const admin=await requireRole(data.token,["admin"]),db=await getDb(),client=await db.connect();
  const amount=Number(data.amount),reason=clean(data.reason,500);
  if(!Number.isFinite(amount)||amount<=0||!reason)fail("Montant et motif du remboursement requis.");
  const idem=clean(data.idempotencyKey,100)||crypto.randomUUID();
  try{
    await client.query("begin");
    const prior=await client.query("select id,status from public.payment_refunds where idempotency_key=$1",[idem]);
    if(prior.rowCount){await client.query("commit");return prior.rows[0];}
    const payment=await client.query(
      "select p.id,p.order_id,p.amount,p.status,o.customer_id,o.order_number from public.payments p join public.orders o on o.id=p.order_id where p.id=$1 for update of p,o",
      [data.paymentId],
    );
    if(!payment.rowCount)fail("Paiement introuvable.");
    if(!["paid","cash_collected","partially_refunded"].includes(payment.rows[0].status))fail("Seul un paiement encaissé peut être remboursé.");
    const refunded=await client.query("select coalesce(sum(amount),0)::numeric(12,2) total from public.payment_refunds where payment_id=$1 and status='completed'",[data.paymentId]);
    const available=Number(payment.rows[0].amount)-Number(refunded.rows[0].total);
    if(amount>available)fail("Le montant dépasse le solde remboursable.");
    const refund=await client.query(
      "insert into public.payment_refunds(payment_id,order_id,amount,reason,idempotency_key,requested_by) values($1,$2,$3,$4,$5,$6) returning id,status",
      [data.paymentId,payment.rows[0].order_id,amount,reason,idem,admin.id],
    );
    await client.query("insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,'refund_requested','payment_refund',$2,$3)",[admin.id,refund.rows[0].id,{paymentId:data.paymentId,amount,reason}]);
    await client.query("commit");
    return refund.rows[0];
  }catch(error){await client.query("rollback");throw error;}finally{client.release();}
});

export const adminUpdateRefund=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  const admin=await requireRole(data.token,["admin"]),db=await getDb(),client=await db.connect();
  const nextStatus=clean(data.status,20);
  if(!["processing","completed","failed","cancelled"].includes(nextStatus))fail("Statut de remboursement invalide.");
  const proofKey=clean(data.proofStorageKey,1024)||null;
  const externalReference=clean(data.externalReference,160)||null;
  if(nextStatus==="completed"&&(!proofKey?.startsWith("refund-proofs/")||!externalReference))fail("Un justificatif privé et une référence de transaction sont obligatoires pour clôturer le remboursement.");
  let customerId=null,orderId=null,orderNumber=null,refundAmount=null;
  try{
    await client.query("begin");
    const found=await client.query(
      "select r.id,r.payment_id,r.order_id,r.amount,r.status,p.amount payment_amount,p.status payment_status,o.customer_id,o.order_number from public.payment_refunds r join public.payments p on p.id=r.payment_id join public.orders o on o.id=r.order_id where r.id=$1 for update of r,p,o",
      [data.refundId],
    );
    if(!found.rowCount)fail("Demande de remboursement introuvable.");
    const row=found.rows[0];
    if(row.status==="completed"&&nextStatus!=="completed")fail("Un remboursement clôturé ne peut plus être modifié.");
    if(nextStatus==="completed"){
      const total=await client.query("select coalesce(sum(amount),0)::numeric(12,2) value from public.payment_refunds where payment_id=$1 and status='completed' and id<>$2",[row.payment_id,row.id]);
      if(Number(total.rows[0].value)+Number(row.amount)>Number(row.payment_amount))fail("Le total des remboursements dépasserait le montant encaissé.");
    }
    await client.query(
      "update public.payment_refunds set status=$2,external_reference=coalesce($3,external_reference),proof_storage_key=coalesce($4,proof_storage_key),processed_by=$5,processed_at=case when $2 in ('completed','failed','cancelled') then now() else processed_at end,updated_at=now() where id=$1",
      [row.id,nextStatus,externalReference,proofKey,admin.id],
    );
    if(nextStatus==="completed"){
      const total=await client.query("select coalesce(sum(amount),0)::numeric(12,2) value from public.payment_refunds where payment_id=$1 and status='completed'",[row.payment_id]);
      const paymentStatus=Number(total.rows[0].value)>=Number(row.payment_amount)?"refunded":"partially_refunded";
      await client.query("update public.payments set status=$2,updated_at=now() where id=$1",[row.payment_id,paymentStatus]);
      await client.query("update public.orders set payment_status=$2,updated_at=now() where id=$1",[row.order_id,paymentStatus]);
      await client.query("insert into public.payment_transactions(payment_id,provider_event_id,event_type,signature_valid,payload,processed_at) values($1,$2,'refund.completed',false,$3,now()) on conflict(provider_event_id) do nothing",[row.payment_id,"admin-refund:"+row.id,{refundId:row.id,amount:row.amount,externalReference,proofStorageKey:proofKey,actorId:admin.id}]);
    }
    await client.query("insert into public.audit_logs(actor_id,action,entity_type,entity_id,details) values($1,$2,'payment_refund',$3,$4)",[admin.id,"refund_"+nextStatus,row.id,{externalReference,proofStorageKey:proofKey}]);
    customerId=row.customer_id;orderId=row.order_id;orderNumber=row.order_number;refundAmount=Number(row.amount);
    await client.query("commit");
  }catch(error){await client.query("rollback");throw error;}finally{client.release();}
  if(nextStatus==="completed"||nextStatus==="failed"){
    const {createNotification}=await import("./notifications.server");
    await createNotification(db,{
      userId:customerId,type:"refund_update",
      title:nextStatus==="completed"?"Remboursement effectué":"Remboursement non effectué",
      message:nextStatus==="completed"
        ? "Le remboursement de "+refundAmount.toLocaleString("fr-HT")+" HTG pour la commande "+orderNumber+" a été enregistré."
        : "La demande de remboursement de la commande "+orderNumber+" n'a pas été effectuée. Contactez Lama Market pour les détails.",
      data:{orderId,orderNumber,refundId:data.refundId,status:nextStatus},
    });
  }
  return {ok:true,status:nextStatus};
});

export const getRefundProofUploadUrl=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const refund=await (await getDb()).query("select id from public.payment_refunds where id=$1",[data.refundId]);
  if(!refund.rowCount)fail("Demande de remboursement introuvable.");
  return (await import("./storage.server")).createRefundProofUpload({contentType:data.contentType,size:Number(data.size)});
});

export const getRefundProofDownloadUrl=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  const result=await (await getDb()).query("select proof_storage_key from public.payment_refunds where id=$1",[data.refundId]);
  if(!result.rowCount||!result.rows[0].proof_storage_key)fail("Justificatif introuvable.");
  const key=result.rows[0].proof_storage_key;
  if(!key.startsWith("refund-proofs/"))fail("Justificatif invalide.");
  return {url:await (await import("./storage.server")).createRefundProofDownload({key})};
});

export const adminListNotifications=createServerFn({method:"GET"}).validator((data)=>data).handler(async({data})=>{
  const admin=await requireRole(data.token,["admin"]);
  const result=await (await getDb()).query(
    "select n.id,n.type,n.title,n.message,n.data,n.read_at,n.created_at,d.status email_status,d.error_message email_error from public.notifications n left join public.notification_deliveries d on d.notification_id=n.id and d.channel='email' where n.user_id=$1 order by n.created_at desc limit 50",
    [admin.id],
  );
  return result.rows;
});


export const adminReconcilePendingPayments=createServerFn({method:"POST"}).validator((data)=>data).handler(async({data})=>{
  await requireRole(data.token,["admin"]);
  return {scanned:0,confirmed:0,pending:0,errors:0,skipped:true,message:"Aucun prestataire de paiement en ligne n’est configuré. Les commandes restent en paiement à la livraison."};
});

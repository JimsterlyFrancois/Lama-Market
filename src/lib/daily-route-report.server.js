import { createHash } from "node:crypto";
import { getDb } from "./db.server.js";
import { storeRoutePdf } from "./storage.server.js";

const TIME_ZONE = "America/Port-au-Prince";

function localDateTime(value) {
  return new Intl.DateTimeFormat("fr-HT", {
    timeZone: TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(value));
}

function cleanPdfText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
    .slice(0, 1200);
}

function makeDocument(PDFDocument, title) {
  return new PDFDocument({
    size: "A4",
    margin: 42,
    info: {
      Title: title,
      Author: "Lama Market",
      Subject: "Rapport GPS des livraisons",
      Creator: "Lama Market - Archive administrative",
    },
  });
}

async function finishPdf(document) {
  const chunks = [];
  const result = new Promise((resolve, reject) => {
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
  });
  document.end();
  return result;
}

function appendRouteDrawing(document, routePoints) {
  if (!routePoints.length) return;
  if (document.y + 175 > document.page.height - document.page.margins.bottom) document.addPage();
  document.font("Helvetica-Bold").fontSize(8).fillColor("#171717").text("Tracé schématique du parcours");
  const left = 42, top = document.y + 5, width = 510, height = 118, padding = 12;
  const latitudes = routePoints.map((point) => Number(point.latitude));
  const longitudes = routePoints.map((point) => Number(point.longitude));
  const minLat = Math.min(...latitudes), maxLat = Math.max(...latitudes);
  const minLon = Math.min(...longitudes), maxLon = Math.max(...longitudes);
  const latSpan = Math.max(maxLat - minLat, 0.00001);
  const lonSpan = Math.max(maxLon - minLon, 0.00001);
  const coordinates = routePoints.map((point) => ({
    x: left + padding + ((Number(point.longitude) - minLon) / lonSpan) * (width - padding * 2),
    y: top + padding + ((maxLat - Number(point.latitude)) / latSpan) * (height - padding * 2),
  }));
  document.save();
  document.lineWidth(0.7).strokeColor("#c7c7c7").rect(left, top, width, height).stroke();
  if (coordinates.length > 1) {
    document.lineWidth(2).strokeColor("#176b45").moveTo(coordinates[0].x, coordinates[0].y);
    for (const coordinate of coordinates.slice(1)) document.lineTo(coordinate.x, coordinate.y);
    document.stroke();
  }
  document.fillColor("#176b45").circle(coordinates[0].x, coordinates[0].y, 3.5).fill();
  document.fillColor("#b42318").circle(coordinates.at(-1).x, coordinates.at(-1).y, 3.5).fill();
  document.restore();
  document.y = top + height + 12;
  document.font("Helvetica").fontSize(7).fillColor("#555555")
    .text("Départ : vert | Dernière position enregistrée : rouge | Schéma non cartographique.");
  document.moveDown(0.35);
}

function appendPointDetails(document, point, index) {
  if (document.y + 100 > document.page.height - document.page.margins.bottom) document.addPage();
  document.font("Helvetica-Bold").fontSize(8).fillColor("#171717")
    .text("Point GPS " + (index + 1) + " - " + localDateTime(point.recorded_at) + " (heure d'Haïti)");
  const canonical = JSON.stringify({
    deliveryId: point.delivery_id,
    courierId: point.courier_id,
    recordedAt: new Date(point.recorded_at).toISOString(),
    latitude: Number(point.latitude),
    longitude: Number(point.longitude),
    accuracy: point.accuracy_m == null ? null : Number(point.accuracy_m),
    heading: point.heading_deg == null ? null : Number(point.heading_deg),
    speed: point.speed_mps == null ? null : Number(point.speed_mps),
  });
  document.font("Helvetica").fontSize(8).fillColor("#252525")
    .text("UTC : " + new Date(point.recorded_at).toISOString())
    .text("Latitude : " + String(Number(point.latitude)) + " | Longitude : " + String(Number(point.longitude)) +
      " | Précision : " + (point.accuracy_m == null ? "non fournie" : String(Number(point.accuracy_m)) + " m"))
    .text("Vitesse : " + (point.speed_mps == null ? "non fournie" : String(Number(point.speed_mps)) + " m/s") +
      " | Cap : " + (point.heading_deg == null ? "non fourni" : String(Number(point.heading_deg)) + "°"))
    .fontSize(6.5).text("JSON exact utilisé pour l'empreinte : " + canonical, { width: 510 })
    .fontSize(8).text("SHA-256 : " + point.record_hash, { width: 510 })
    .text("Empreinte précédente : " + (point.previous_hash || "Aucune - premier point"), { width: 510 });
  document.moveDown(0.4);
}

async function renderDeliveryRoutePdf({ points, events, closedAt, status }) {
  const imported = await import("pdfkit");
  const PDFDocument = imported.default || imported;
  const first = points[0];
  const document = makeDocument(PDFDocument, "Parcours GPS - " + first.order_number);
  document.font("Helvetica-Bold").fontSize(20).fillColor("#171717").text("LAMA MARKET");
  document.moveDown(0.35);
  document.fontSize(15).text("Dossier individuel de parcours GPS");
  document.moveDown(0.4);
  document.font("Helvetica").fontSize(9).fillColor("#333333")
    .text("Commande : " + cleanPdfText(first.order_number))
    .text("Identifiant de livraison : " + first.delivery_id)
    .text("Identifiant du livreur : " + first.courier_id)
    .text("Livreur : " + cleanPdfText(first.courier_name))
    .text("Statut de clôture : " + cleanPdfText(status))
    .text("Clôturée le : " + localDateTime(closedAt) + " (heure d'Haïti)")
    .text("Premier point : " + localDateTime(first.recorded_at) + " (heure d'Haïti)")
    .text("Dernier point : " + localDateTime(points.at(-1).recorded_at) + " (heure d'Haïti)")
    .text("Nombre de points : " + points.length);
  document.moveDown(0.45);
  document.fontSize(8).fillColor("#444444")
    .text("Les coordonnées sont les positions reçues et horodatées par le serveur. Leur fréquence dépend du GPS, de l'autorisation, de l'activité de l'application et de la connexion. Les intervalles sans point ne sont pas reconstitués.");
  document.moveDown(0.3)
    .text("Intégrité : chaque SHA-256 est calculé sur l'empreinte précédente (ou LAMA-MARKET-ROUTE-V1 pour le premier point), suivie d'un saut de ligne et du JSON exact affiché pour le point. L'historique est append-only dans la base. Ces mécanismes rendent les altérations détectables, sans constituer une certification ou une garantie d'admissibilité judiciaire.");
  document.moveDown(0.4);
  appendRouteDrawing(document, points);
  for (let i = 0; i < points.length; i += 1) appendPointDetails(document, points[i], i);
  if (events.length) {
    if (document.y > document.page.height - document.page.margins.bottom - 70) document.addPage();
    document.moveDown(0.4);
    document.font("Helvetica-Bold").fontSize(11).fillColor("#171717").text("Événements de livraison");
    for (const event of events) {
      if (document.y > document.page.height - document.page.margins.bottom - 35) document.addPage();
      document.font("Helvetica").fontSize(8).fillColor("#252525")
        .text(localDateTime(event.created_at) + " - " + cleanPdfText(event.status) +
          (event.note ? " - " + cleanPdfText(event.note) : ""), { width: 510 });
    }
  }
  return finishPdf(document);
}

async function renderDailySummaryPdf({ reportDate, periodStart, periodEnd, dailyRoutes, routePdfs }) {
  const imported = await import("pdfkit");
  const PDFDocument = imported.default || imported;
  const document = makeDocument(PDFDocument, "Rapport GPS journalier - " + reportDate);
  document.font("Helvetica-Bold").fontSize(20).fillColor("#171717").text("LAMA MARKET");
  document.moveDown(0.4);
  document.fontSize(15).text("Rapport journalier des livraisons");
  document.moveDown(0.35);
  document.font("Helvetica").fontSize(10).fillColor("#333333")
    .text("Date : " + reportDate + " (heure d'Haïti)")
    .text("Période : " + localDateTime(periodStart) + " - " + localDateTime(periodEnd));
  document.text("Généré le : " + localDateTime(new Date()));
  document.moveDown(0.6);
  const totalPoints = dailyRoutes.reduce((sum, route) => sum + Number(route.point_count), 0);
  document.font("Helvetica-Bold").fontSize(10).text("Synthèse de la journée");
  document.font("Helvetica").fontSize(9)
    .text("Livraisons ayant transmis au moins un point GPS : " + dailyRoutes.length)
    .text("Points GPS reçus ce jour : " + totalPoints)
    .text("Dossiers PDF individuels créés : " + routePdfs.length);
  document.moveDown(0.55);
  document.fontSize(8).fillColor("#444444")
    .text("Ce rapport quotidien couvre l'ensemble des livreurs et livraisons de la base de production. Chaque dossier individuel de parcours est archivé dans un fichier PDF distinct lorsqu'une livraison est clôturée. Les livraisons toujours ouvertes restent listées ici et leur dossier individuel sera créé à leur clôture.");
  document.moveDown(0.6);
  document.font("Helvetica-Bold").fontSize(11).fillColor("#171717").text("Livraisons suivies pendant la journée");
  if (!dailyRoutes.length) {
    document.font("Helvetica").fontSize(9).text("Aucun point GPS n'a été enregistré sur cette journée.");
  }
  for (const route of dailyRoutes) {
    if (document.y > document.page.height - document.page.margins.bottom - 90) document.addPage();
    const routePdf = routePdfs.find((item) => item.delivery_id === route.delivery_id);
    document.moveDown(0.35);
    document.font("Helvetica-Bold").fontSize(9).fillColor("#171717")
      .text(cleanPdfText(route.order_number) + " - " + cleanPdfText(route.courier_name));
    document.font("Helvetica").fontSize(8).fillColor("#252525")
      .text("Livraison : " + route.delivery_id + " | Statut : " + cleanPdfText(route.delivery_status))
      .text("Points GPS de la journée : " + route.point_count)
      .text("Début du suivi : " + localDateTime(route.first_recorded_at) +
        " | Dernier point : " + localDateTime(route.last_recorded_at))
      .text(routePdf ? "PDF individuel : " + routePdf.storage_key + " | SHA-256 : " + routePdf.sha256
        : "PDF individuel : en attente de clôture de la livraison.");
  }
  document.moveDown(0.5);
  document.font("Helvetica-Bold").fontSize(8).fillColor("#444444")
    .text("Confidentialité : les coordonnées GPS et les dossiers individuels sont réservés à l'administration Lama Market. Ce document constitue une trace interne, non une certification judiciaire.");
  return finishPdf(document);
}

async function loadDeliveryPoints(client, deliveryId) {
  const result = await client.query(
    `select rp.id,rp.delivery_id,rp.courier_id,rp.latitude,rp.longitude,
       rp.accuracy_m,rp.heading_deg,rp.speed_mps,rp.recorded_at,rp.previous_hash,rp.record_hash,
       o.order_number,cp.display_name courier_name
     from public.delivery_route_points rp
     join public.deliveries d on d.id=rp.delivery_id
     join public.orders o on o.id=d.order_id
     join public.courier_profiles cp on cp.user_id=rp.courier_id
     where rp.delivery_id=$1
     order by rp.recorded_at,rp.id`,
    [deliveryId],
  );
  return result.rows;
}

async function loadDeliveryEvents(client, deliveryId) {
  const result = await client.query(
    "select status,note,created_at from public.delivery_events where delivery_id=$1 order by created_at,id",
    [deliveryId],
  );
  return result.rows;
}

async function ensureDeliveryRoutePdf(client, delivery, reportDate) {
  const existing = await client.query(
    "select id,storage_key,sha256,point_count,delivery_id from public.delivery_route_pdf_reports where delivery_id=$1",
    [delivery.id],
  );
  if (existing.rowCount) return existing.rows[0];
  const points = await loadDeliveryPoints(client, delivery.id);
  if (!points.length) return null;
  const events = await loadDeliveryEvents(client, delivery.id);
  const bytes = await renderDeliveryRoutePdf({
    points,
    events,
    closedAt: delivery.closed_at,
    status: delivery.status,
  });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const storageKey = "route-reports/deliveries/" + delivery.id + ".pdf";
  const fileName = "lama-market-parcours-" + String(delivery.order_number).replace(/[^a-zA-Z0-9_-]/g, "_") + ".pdf";
  await storeRoutePdf({ key: storageKey, bytes, fileName });
  const inserted = await client.query(
    `insert into public.delivery_route_pdf_reports
       (delivery_id,courier_id,report_date,storage_key,sha256,point_count)
     values($1,$2,$3,$4,$5,$6)
     on conflict(delivery_id) do nothing
     returning id,storage_key,sha256,point_count,delivery_id`,
    [delivery.id,delivery.courier_id,reportDate,storageKey,sha256,points.length],
  );
  if (inserted.rowCount) return inserted.rows[0];
  const raced = await client.query(
    "select id,storage_key,sha256,point_count,delivery_id from public.delivery_route_pdf_reports where delivery_id=$1",
    [delivery.id],
  );
  return raced.rows[0] || null;
}

async function sendDailyReportEmail({ recipient, from, apiKey, pdfBytes, fileName, reportDate, sha256 }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [recipient],
      subject: "Lama Market - Rapport GPS journalier - " + reportDate,
      text: "Le rapport GPS journalier est joint à ce message.\nDate : " + reportDate +
        "\nSHA-256 du PDF : " + sha256 +
        "\nLes dossiers individuels des livraisons clôturées sont accessibles séparément dans l'archive administrative.",
      attachments: [{ filename: fileName, content: pdfBytes.toString("base64") }],
    }),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || "Échec de l'envoi de l'e-mail.");
  return payload.id || null;
}

export async function generateDailyDeliveryRouteReports({ targetDate } = {}) {
  const db = getDb();
  const client = await db.connect();
  let locked = false;
  try {
    const reportDateResult = targetDate
      ? await client.query("select $1::date report_date", [targetDate])
      : await client.query(
        "select (now() at time zone 'America/Port-au-Prince')::date - 1 report_date",
      );
    const reportDate = String(reportDateResult.rows[0].report_date).slice(0, 10);
    const lock = await client.query(
      "select pg_try_advisory_lock(hashtext($1)) acquired",
      ["lama-market-daily-delivery-route-report-" + reportDate],
    );
    locked = Boolean(lock.rows[0]?.acquired);
    if (!locked) return { skipped: true, reason: "daily_report_generation_already_running", reportDate };

    const period = await client.query(
      "select $1::date::timestamp at time zone 'America/Port-au-Prince' period_start, ($1::date + 1)::timestamp at time zone 'America/Port-au-Prince' period_end",
      [reportDate],
    );
    const periodStart = period.rows[0].period_start;
    const periodEnd = period.rows[0].period_end;

    const existing = await client.query(
      "select report_date,sha256,delivery_count,point_count,route_pdf_count from public.daily_delivery_route_reports where report_date=$1",
      [reportDate],
    );
    if (existing.rowCount) {
      return { skipped: true, reason: "daily_report_already_exists", reportDate };
    }

    const dailyPointResult = await client.query(
      `select rp.delivery_id,rp.courier_id,rp.recorded_at,
         d.status delivery_status,o.order_number,cp.display_name courier_name,
         count(*) over(partition by rp.delivery_id)::int point_count,
         min(rp.recorded_at) over(partition by rp.delivery_id) first_recorded_at,
         max(rp.recorded_at) over(partition by rp.delivery_id) last_recorded_at
       from public.delivery_route_points rp
       join public.deliveries d on d.id=rp.delivery_id
       join public.orders o on o.id=d.order_id
       join public.courier_profiles cp on cp.user_id=rp.courier_id
       where rp.recorded_at >= $1 and rp.recorded_at < $2
       order by cp.display_name,o.order_number,rp.recorded_at,rp.id`,
      [periodStart,periodEnd],
    );
    const groupedRoutes = new Map();
    for (const point of dailyPointResult.rows) {
      if (!groupedRoutes.has(point.delivery_id)) groupedRoutes.set(point.delivery_id,{
        delivery_id:point.delivery_id,courier_id:point.courier_id,order_number:point.order_number,
        courier_name:point.courier_name,delivery_status:point.delivery_status,
        point_count:point.point_count,first_recorded_at:point.first_recorded_at,last_recorded_at:point.last_recorded_at,
      });
    }
    const dailyRoutes = [...groupedRoutes.values()];

    const closedDeliveriesResult = await client.query(
      `select d.id,d.courier_id,d.status,d.order_id,o.order_number,
         coalesce(d.delivered_at,d.updated_at) closed_at
       from public.deliveries d
       join public.orders o on o.id=d.order_id
       where d.status in ('delivered','returned')
         and coalesce(d.delivered_at,d.updated_at) >= $1
         and coalesce(d.delivered_at,d.updated_at) < $2
         and exists(select 1 from public.delivery_route_points p where p.delivery_id=d.id)
       order by coalesce(d.delivered_at,d.updated_at),o.order_number`,
      [periodStart,periodEnd],
    );
    const routePdfs = [];
    for (const delivery of closedDeliveriesResult.rows) {
      const routePdf = await ensureDeliveryRoutePdf(client,delivery,reportDate);
      if (routePdf) routePdfs.push(routePdf);
    }

    const routePdfDetails = routePdfs.length
      ? await client.query(
        `select r.delivery_id,r.storage_key,r.sha256,r.point_count,o.order_number,cp.display_name courier_name
         from public.delivery_route_pdf_reports r
         join public.deliveries d on d.id=r.delivery_id
         join public.orders o on o.id=d.order_id
         join public.courier_profiles cp on cp.user_id=r.courier_id
         where r.delivery_id=any($1::uuid[])`,
        [routePdfs.map((item)=>item.delivery_id)],
      )
      : {rows:[]};
    const dailyPdfBytes = await renderDailySummaryPdf({
      reportDate,periodStart,periodEnd,dailyRoutes,routePdfs:routePdfDetails.rows,
    });
    const dailySha256 = createHash("sha256").update(dailyPdfBytes).digest("hex");
    const dailyStorageKey = "route-reports/daily/" + reportDate + "-summary.pdf";
    const dailyFileName = "lama-market-rapport-journalier-" + reportDate + ".pdf";
    await storeRoutePdf({key:dailyStorageKey,bytes:dailyPdfBytes,fileName:dailyFileName});

    const inserted = await client.query(
      `insert into public.daily_delivery_route_reports
         (report_date,period_start,period_end,storage_key,sha256,delivery_count,point_count,route_pdf_count)
       values($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict(report_date) do nothing
       returning report_date`,
      [reportDate,periodStart,periodEnd,dailyStorageKey,dailySha256,dailyRoutes.length,
       dailyRoutes.reduce((sum,route)=>sum+Number(route.point_count),0),routePdfs.length],
    );
    if(!inserted.rowCount) return {skipped:true,reason:"daily_report_already_created",reportDate};

    const admins = await client.query(
      `select distinct u.id user_id,u.email
       from public.user_roles r
       join neon_auth."user" u on u.id=r.user_id
       where r.role='admin' and r.is_active=true`,
    );
    const apiKey=process.env.RESEND_API_KEY,from=process.env.LAMA_MARKET_FROM_EMAIL;
    const recipients=admins.rows.filter((admin)=>admin.email);
    let emailStatus="not_configured",emailRecipientCount=0;
    if(apiKey&&from&&recipients.length){
      let sent=0;
      for(const admin of recipients){
        try{
          await sendDailyReportEmail({
            recipient:admin.email,from,apiKey,pdfBytes:dailyPdfBytes,
            fileName:dailyFileName,reportDate,sha256:dailySha256,
          });
          sent+=1;
        }catch(error){
          console.error("Échec de l'envoi du rapport GPS journalier à un administrateur.",error);
        }
      }
      emailRecipientCount=sent;
      emailStatus=sent===recipients.length?"sent":sent>0?"partial":"failed";
    }

    for(const admin of admins.rows){
      await client.query(
        `insert into public.notifications(user_id,type,title,message,data)
         values($1,'daily_route_report',$2,$3,$4)`,
        [admin.user_id,"Rapport GPS journalier disponible",
          "Le rapport GPS du "+reportDate+" est archivé. "+routePdfs.length+" dossier(s) individuel(s) de parcours sont disponibles séparément.",
          {reportDate,deliveryCount:dailyRoutes.length,pointCount:dailyRoutes.reduce((sum,route)=>sum+Number(route.point_count),0),
            routePdfCount:routePdfs.length,sha256:dailySha256,emailStatus}],
      );
    }
    await client.query(
      "update public.daily_delivery_route_reports set email_status=$2,email_recipient_count=$3 where report_date=$1",
      [reportDate,emailStatus,emailRecipientCount],
    );

    return {
      created:true,reportDate,deliveryCount:dailyRoutes.length,
      pointCount:dailyRoutes.reduce((sum,route)=>sum+Number(route.point_count),0),
      routePdfCount:routePdfs.length,sha256:dailySha256,emailStatus,emailRecipientCount,
    };
  }finally{
    if(locked){
      await client.query("select pg_advisory_unlock(hashtext($1))",["lama-market-daily-delivery-route-report-"+(targetDate||"auto")]).catch(()=>{});
    }
    client.release();
  }
}

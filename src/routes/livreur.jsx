import { useEffect,useMemo,useRef,useState } from "react";
import { createFileRoute,Link } from "@tanstack/react-router";
import { getAccessToken } from "../lib/auth-client";
import { useRealtimeSync } from "../lib/useRealtimeSync";
import { retryTransientRequest } from "../lib/resilient-load";
import { getPreciseCurrentPosition,isPrecisePosition,formatPositionAccuracy,MAX_GPS_ACCURACY_METERS } from "../lib/geolocation";
import { getCourierDeliveries,courierUpdateDelivery,getDeliveryProofUploadUrl,updateCourierLiveLocation } from "../lib/commerce";
export const Route=createFileRoute("/livreur")({component:CourierPage});

function CourierPage(){
 const [rows,setRows]=useState([]),[loadMessage,setLoadMessage]=useState("Chargement des livraisons…"),[gpsMessage,setGpsMessage]=useState(""),[actionMessage,setActionMessage]=useState(""),[busy,setBusy]=useState("");
 const [activeFilter,setActiveFilter]=useState("open"),[deliverySearch,setDeliverySearch]=useState("");
 const [loadWarning,setLoadWarning]=useState(false);
 const loadRequestRef=useRef(null),loadQueuedRef=useRef(false);

 async function load(){
  if(loadRequestRef.current){
   loadQueuedRef.current=true;
   return loadRequestRef.current;
  }
  const request=(async()=>{
   try{
    const token=await retryTransientRequest(()=>getAccessToken());
    const nextRows=await retryTransientRequest(()=>getCourierDeliveries({data:{token}}));
    setRows(nextRows);
    setLoadMessage("");
    setLoadWarning(false);
   }catch(error){
    setLoadMessage(rows.length
     ?"La connexion a échoué pendant l’actualisation. Vos livraisons déjà affichées restent disponibles."
     :"Les livraisons ne sont pas accessibles pour le moment. Aucune mission ni donnée n’a été supprimée. Vérifiez la connexion puis réessayez.");
    setLoadWarning(true);
   }
  })();
  loadRequestRef.current=request;
  try{
   return await request;
  }finally{
   if(loadRequestRef.current===request)loadRequestRef.current=null;
   if(loadQueuedRef.current){
    loadQueuedRef.current=false;
    setTimeout(()=>void load(),400);
   }
  }
 }
 useEffect(()=>{void load();},[]);
 useEffect(()=>{
  const reconnect=()=>{void load();};
  window.addEventListener("online",reconnect);
  return ()=>window.removeEventListener("online",reconnect);
 },[]);
 useRealtimeSync(load);
 const hasActiveDelivery=rows.some(row=>row.status==="in_transit");
 const counts={
  open:rows.filter(row=>["assigned","preparing","failed"].includes(row.status)).length,
  transit:rows.filter(row=>row.status==="in_transit").length,
  completed:rows.filter(row=>["delivered","returned"].includes(row.status)).length,
 };
 const filteredRows=useMemo(()=>{
  const query=deliverySearch.trim().toLocaleLowerCase("fr");
  return rows.filter(row=>{
   const statusMatch=activeFilter==="all"||
    (activeFilter==="open"&&["assigned","preparing","failed"].includes(row.status))||
    (activeFilter==="transit"&&row.status==="in_transit")||
    (activeFilter==="completed"&&["delivered","returned"].includes(row.status));
   const address=row.address_snapshot||{};
   const text=[row.order_number,row.recipient_name,address.recipientName,address.phone,address.addressLine,address.area,address.city].filter(Boolean).join(" ").toLocaleLowerCase("fr");
   return statusMatch&&(!query||text.includes(query));
  });
 },[rows,activeFilter,deliverySearch]);
 useEffect(()=>{
  if(!hasActiveDelivery||typeof navigator==="undefined"||!navigator.geolocation)return undefined;
  let lastSentAt=0,sending=false,precisionWarningShown=false;
  const watchId=navigator.geolocation.watchPosition(async position=>{
   if(!isPrecisePosition(position,MAX_GPS_ACCURACY_METERS)){
    if(!precisionWarningShown){
     precisionWarningShown=true;
     setGpsMessage("Le GPS ne fournit qu'une position approximative ("+formatPositionAccuracy(position.coords?.accuracy)+"). Le suivi attend une précision de 1 km ou moins.");
    }
    return;
   }
   precisionWarningShown=false;
   const now=Date.now();
   if(sending||now-lastSentAt<15000)return;
   sending=true;lastSentAt=now;
   try{
    const token=await getAccessToken();
    await updateCourierLiveLocation({data:{
     token,latitude:position.coords.latitude,longitude:position.coords.longitude,
     accuracy:position.coords.accuracy,heading:position.coords.heading,speed:position.coords.speed,
    }});
    setGpsMessage("");
   }catch{
    setGpsMessage("La position GPS n'a pas pu être actualisée. Vérifiez la connexion.");
   }finally{sending=false;}
  },()=>{
   setGpsMessage("Le signal GPS est indisponible. Vérifiez l'autorisation de localisation précise.");
  },{enableHighAccuracy:true,maximumAge:0,timeout:25000});
  return ()=>navigator.geolocation.clearWatch(watchId);
 },[hasActiveDelivery]);
 async function update(id,payload){
  setBusy(id);setActionMessage("");
  try{const token=await getAccessToken();await courierUpdateDelivery({data:{token,deliveryId:id,...payload}});await load();}
  catch(e){setActionMessage(e.message||"Mise à jour impossible.");}
  finally{setBusy("");}
 }
 return <main className="commerce-page">
  <header className="commerce-header"><Link to="/">← Boutique</Link><strong className="commerce-brand"><img src="/images/lama-market-logo.svg" alt="" aria-hidden="true"/>Espace livreur</strong><Link to="/compte">Mon compte</Link></header>
  <div className="commerce-container">
   <div className="commerce-title"><span>ÉQUIPE LAMA MARKET</span><h1>Mes livraisons</h1><p>Consultez les missions qui vous sont attribuées, les coordonnées du destinataire et les instructions de remise.</p></div>
   {loadMessage&&<div className="commerce-panel" role="status"><span>{loadMessage}</span>{loadWarning&&<button type="button" className="text-button" onClick={()=>void load()}>Réessayer</button>}</div>}
   {gpsMessage&&<div className="commerce-panel" role="status">{gpsMessage}</div>}
   {actionMessage&&<div className="commerce-panel" role="status">{actionMessage}</div>}
   {!loadMessage&&<div className="courier-workspace-tools">
    <div className="courier-workspace-metrics">
     <article><small>À traiter</small><strong>{counts.open}</strong></article>
     <article><small>En livraison</small><strong>{counts.transit}</strong></article>
     <article><small>Terminées</small><strong>{counts.completed}</strong></article>
    </div>
    <div className="courier-workspace-filters" role="tablist" aria-label="Filtrer les livraisons">
     <button type="button" role="tab" aria-selected={activeFilter==="open"} className={activeFilter==="open"?"is-active":""} onClick={()=>setActiveFilter("open")}>À traiter</button>
     <button type="button" role="tab" aria-selected={activeFilter==="transit"} className={activeFilter==="transit"?"is-active":""} onClick={()=>setActiveFilter("transit")}>En cours</button>
     <button type="button" role="tab" aria-selected={activeFilter==="completed"} className={activeFilter==="completed"?"is-active":""} onClick={()=>setActiveFilter("completed")}>Terminées</button>
     <button type="button" role="tab" aria-selected={activeFilter==="all"} className={activeFilter==="all"?"is-active":""} onClick={()=>setActiveFilter("all")}>Toutes</button>
    </div>
    <label className="courier-workspace-search">Rechercher une mission
     <input type="search" value={deliverySearch} onChange={event=>setDeliverySearch(event.target.value)} placeholder="Commande, destinataire ou adresse"/>
    </label>
   </div>}
   {filteredRows.map(d=><Delivery key={d.id} item={d} busy={busy===d.id} onUpdate={update}/>)}
   {!loadMessage&&!rows.length&&<div className="commerce-panel">Aucune livraison ne vous est attribuée.</div>}
   {!loadMessage&&rows.length>0&&!filteredRows.length&&<div className="commerce-panel">Aucune mission ne correspond à ce filtre ou à cette recherche.</div>}
  </div>
 </main>;
}

function nextStatus(current){
 const next={assigned:"preparing",preparing:"in_transit",in_transit:"delivered",failed:"in_transit"};
 return next[current]||current;
}
function Delivery({item,busy,onUpdate}){
 const [status,setStatus]=useState(nextStatus(item.status));
 const [cash,setCash]=useState(false);
 const [proof,setProof]=useState(null);
 const [recipientName,setRecipientName]=useState(item.recipient_name||item.address_snapshot?.recipientName||"");
 const [failureReason,setFailureReason]=useState(item.failure_reason||"");
 const [note,setNote]=useState(item.courier_note||"");
 const [uploading,setUploading]=useState(false);
 const address=item.address_snapshot||{};
 const deliveryLabels={assigned:"Attribuée",preparing:"En préparation",in_transit:"En livraison",delivered:"Livrée",failed:"Échec",returned:"Retournée"};
 useEffect(()=>{setStatus(nextStatus(item.status));},[item.status]);
 async function submit(){
  setUploading(true);
  try{
   let proofUrl=item.proof_url||"";
   let location;
   if(status==="in_transit"&&item.status!=="in_transit"){
    if(typeof navigator==="undefined"||!navigator.geolocation){
     throw new Error("La géolocalisation GPS est obligatoire pour démarrer une livraison sur cet appareil.");
    }
    const position=await getPreciseCurrentPosition();
    if(!Number.isFinite(position.coords.latitude)||!Number.isFinite(position.coords.longitude)){
     throw new Error("Aucune position GPS valide reçue. La livraison ne peut pas démarrer.");
    }
    location={
     latitude:position.coords.latitude,longitude:position.coords.longitude,
     accuracy:position.coords.accuracy,heading:position.coords.heading,speed:position.coords.speed,
    };
   }
   if(proof){
    const token=await getAccessToken();
    const signed=await getDeliveryProofUploadUrl({data:{token,deliveryId:item.id,contentType:proof.type,size:proof.size}});
    const response=await fetch(signed.uploadUrl,{method:"PUT",headers:signed.headers,body:proof});
    if(!response.ok)throw new Error("L'envoi de la preuve de livraison a échoué.");
    proofUrl=signed.key;
   }
   await onUpdate(item.id,{status,cashCollected:cash,recipientName,failureReason,note,proofUrl,location});
   setProof(null);
  }catch(e){window.alert(e.message||"Impossible d'enregistrer la livraison.");}
  finally{setUploading(false);}
 }
 const terminal=["delivered","returned"].includes(item.status);
 return <article className="commerce-panel delivery-card">
  <div className="order-head"><strong>{item.order_number}</strong><span>{deliveryLabels[item.status]||item.status}</span></div>
  <div className="delivery-recipient">
   <strong>{address.recipientName||item.recipient_name||"Destinataire"}</strong>
   {address.phone&&<a href={"tel:"+address.phone}>{address.phone}</a>}
   <p>{address.addressLine||"Adresse non renseignée"}</p>
   <p>{[address.area,address.city,address.department].filter(Boolean).join(" · ")}</p>
   {address.landmark&&<p>Repère : {address.landmark}</p>}
   {address.instructions&&<p>Instructions : {address.instructions}</p>}
   {item.customer_note&&<p>Note du client : {item.customer_note}</p>}
  </div>
  <div className="delivery-financial"><strong>Montant de la commande : {Number(item.total).toLocaleString("fr-HT")} HTG</strong><span>Frais de livraison : {Number(item.fee).toLocaleString("fr-HT")} HTG</span><span>Paiement : {item.payment_status}</span></div>
  {terminal?<p className="muted-note">Cette livraison est clôturée.</p>:<>
   <label className="inline-label">Étape de livraison<select value={status} onChange={e=>setStatus(e.target.value)}>
    {item.status==="assigned"&&<option value="preparing">En préparation</option>}
    {["assigned","preparing","failed"].includes(item.status)&&<option value="in_transit">En cours de livraison</option>}
    {["preparing","in_transit","failed"].includes(item.status)&&<option value="failed">Échec de livraison</option>}
    {item.status==="failed"&&<option value="returned">Retour à la boutique</option>}
    {["in_transit","preparing"].includes(item.status)&&<option value="delivered">Livrée</option>}
   </select></label>
   {status==="in_transit"&&item.status!=="in_transit"&&<p className="muted-note">La géolocalisation GPS est obligatoire pour démarrer. Les positions horodatées sont archivées pendant la livraison dans un historique réservé à l'administration. Le suivi en direct s'arrête à la clôture, mais les points déjà enregistrés restent dans les rapports hebdomadaires.</p>}
   {status==="delivered"&&<label>Nom de la personne ayant reçu la commande<input value={recipientName} onChange={e=>setRecipientName(e.target.value)} placeholder="Nom du réceptionnaire"/></label>}
   {status==="failed"&&<label>Raison de l'échec<input required value={failureReason} onChange={e=>setFailureReason(e.target.value)} placeholder="Destinataire absent, adresse incorrecte..."/></label>}
   {(status==="failed"||status==="returned")&&<label>Note pour l'administration<textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="Décrivez la situation"/></label>}
   {status==="delivered"&&<label>Preuve de remise (facultatif · JPG, PNG ou WebP · 5 Mo maximum)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>setProof(e.target.files?.[0]||null)}/></label>}
   {item.payment_status==="cash_due"&&status==="delivered"&&<label className="check-label"><input type="checkbox" checked={cash} onChange={e=>setCash(e.target.checked)}/> Paiement en espèces reçu</label>}
   <button className="account-submit" disabled={busy||uploading||(status==="delivered"&&item.payment_status==="cash_due"&&!cash)||(status==="failed"&&!failureReason.trim())||((status==="failed"||status==="returned")&&!note.trim())} onClick={submit}>{uploading?"Envoi de la preuve…":busy?"Enregistrement…":"Enregistrer la mise à jour"}</button>
  </>}
 </article>;
}

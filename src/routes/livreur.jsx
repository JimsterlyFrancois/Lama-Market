import { useEffect,useState } from "react";
import { Navigation, Phone, RefreshCw } from "lucide-react";
import { createFileRoute,Link } from "@tanstack/react-router";
import { getAccessToken } from "../lib/auth-client";
import { useRealtimeSync } from "../lib/useRealtimeSync";
import { getPreciseCurrentPosition,isPrecisePosition,formatPositionAccuracy,MAX_GPS_ACCURACY_METERS,watchCurrentPosition,openNavigationToAddress } from "../lib/geolocation";
import { getCourierDeliveries,courierUpdateDelivery,getDeliveryProofUploadUrl,updateCourierLiveLocation } from "../lib/commerce";
export const Route=createFileRoute("/livreur")({component:CourierPage});

function CourierPage(){
 const [rows,setRows]=useState([]),[message,setMessage]=useState("Chargement…"),[busy,setBusy]=useState("");
 const [refreshing,setRefreshing]=useState(false);
 async function load(){
  try{const token=await getAccessToken();setRows(await getCourierDeliveries({data:{token}}));setMessage("");}
  catch(e){setMessage(e.message||"Impossible de charger les livraisons.");}
 }
 useEffect(()=>{load();},[]);
 useRealtimeSync(load);
 const hasActiveDelivery=rows.some(row=>row.status==="in_transit");
 useEffect(()=>{
  if(!hasActiveDelivery)return undefined;
  let alive=true,lastSentAt=0,sending=false,precisionWarningShown=false,stopWatching=null;
  watchCurrentPosition(async position=>{
   if(!alive)return;
   if(!isPrecisePosition(position,MAX_GPS_ACCURACY_METERS)){
    if(!precisionWarningShown){precisionWarningShown=true;setMessage("Le GPS ne fournit qu'une position approximative ("+formatPositionAccuracy(position.coords?.accuracy)+"). Le suivi attend une précision de 1 km ou moins.");}
    return;
   }
   precisionWarningShown=false;
   const now=Date.now();if(sending||now-lastSentAt<15000)return;sending=true;lastSentAt=now;
   try{
    const token=await getAccessToken();
    await updateCourierLiveLocation({data:{token,latitude:position.coords.latitude,longitude:position.coords.longitude,accuracy:position.coords.accuracy,heading:position.coords.heading,speed:position.coords.speed}});
    if(alive)setMessage("");
   }catch{if(alive)setMessage("La position GPS n'a pas pu être actualisée. Vérifiez la connexion.");}
   finally{sending=false;}
  },()=>{if(alive)setMessage("Le signal GPS satellite est indisponible. Vérifiez l'autorisation de localisation précise.");},
  {enableHighAccuracy:true,maximumAge:0,timeout:25000,minimumUpdateIntervalMs:3000})
   .then(stop=>{if(!alive)void stop();else stopWatching=stop;})
   .catch(error=>{if(alive)setMessage(error?.message||"Le GPS satellite est indisponible sur cet appareil.");});
  return ()=>{alive=false;void stopWatching?.();};
 },[hasActiveDelivery]);
 async function refreshDeliveries(){
  if(refreshing)return;
  setRefreshing(true);
  try{await load();}finally{setRefreshing(false);}
 }
 async function navigateToDelivery(address){
  const destination=[address.addressLine,address.area,address.city,address.department,address.landmark]
   .filter(Boolean).join(", ");
  if(!destination){setMessage("L'adresse du destinataire n'est pas suffisamment renseignée.");return;}
  try{await openNavigationToAddress(destination);}
  catch(error){setMessage(error.message||"Impossible d'ouvrir l'application de navigation.");}
 }
 async function update(id,payload){
  setBusy(id);setMessage("");
  try{const token=await getAccessToken();await courierUpdateDelivery({data:{token,deliveryId:id,...payload}});await load();}
  catch(e){setMessage(e.message||"Mise à jour impossible.");}
  finally{setBusy("");}
 }
 return <main className="commerce-page">
  <header className="commerce-header courier-workspace-header"><Link to="/">← Boutique</Link><strong className="commerce-brand"><img src="/images/lama-market-logo.svg" alt="" aria-hidden="true"/>Espace livreur</strong><div className="courier-header-actions"><button type="button" className="courier-refresh-button" onClick={()=>void refreshDeliveries()} disabled={refreshing}><RefreshCw size={16} className={refreshing?"is-spinning":""}/><span>Actualiser</span></button><Link to="/compte">Mon compte</Link></div></header>
  <div className="commerce-container">
   <div className="commerce-title courier-page-title"><span>ÉQUIPE LAMA MARKET</span><h1>Mes livraisons</h1><p>Vos missions, l'itinéraire GPS et la preuve de remise.</p></div>
   <section className={hasActiveDelivery?"courier-gps-status active":"courier-gps-status"} role="status" aria-live="polite">
    <Navigation size={20}/>
    <div><strong>{hasActiveDelivery?"Suivi GPS satellite actif":"GPS en attente"}</strong><small>{hasActiveDelivery?"Le suivi fonctionne pendant que l'espace livreur reste ouvert. Gardez l'application ouverte pendant le trajet.":"Le GPS démarrera automatiquement au passage d'une livraison en cours."}</small></div>
    <span>{hasActiveDelivery?"ACTIF":"VEILLE"}</span>
   </section>
   {message&&<div className="commerce-panel courier-message" role="status">{message}</div>}
   {rows.map(d=><Delivery key={d.id} item={d} busy={busy===d.id} onUpdate={update} onNavigate={navigateToDelivery}/>)}
   {!message&&!rows.length&&<div className="commerce-panel">Aucune livraison ne vous est attribuée.</div>}
  </div>
 </main>;
}

function nextStatus(current){
 const next={assigned:"preparing",preparing:"in_transit",in_transit:"delivered",failed:"in_transit"};
 return next[current]||current;
}
function Delivery({item,busy,onUpdate,onNavigate}){
 const [status,setStatus]=useState(nextStatus(item.status));
 const [cash,setCash]=useState(false);
 const [proof,setProof]=useState(null);
 const [recipientName,setRecipientName]=useState(item.recipient_name||item.address_snapshot?.recipientName||"");
 const [failureReason,setFailureReason]=useState(item.failure_reason||"");
 const [note,setNote]=useState(item.courier_note||"");
 const [uploading,setUploading]=useState(false);
 const address=item.address_snapshot||{};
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
  <div className="order-head"><strong>{item.order_number}</strong><span>{item.status}</span></div>
  <div className="delivery-recipient">
   <strong>{address.recipientName||item.recipient_name||"Destinataire"}</strong>
   <div className="delivery-quick-actions">
    {address.phone&&<a className="delivery-action-button secondary" href={"tel:"+address.phone}><Phone size={16}/>Appeler</a>}
    {(address.addressLine||address.area||address.city)&&<button type="button" className="delivery-action-button primary" onClick={()=>onNavigate(address)}><Navigation size={16}/>Itinéraire GPS</button>}
   </div>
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

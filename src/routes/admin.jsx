import { useEffect,useRef,useState } from "react";
import ProductCodeScanner from "../components/staff/ProductCodeScanner";
import { createFileRoute,Link,useNavigate } from "@tanstack/react-router";
import { getAccessToken } from "../lib/auth-client";
import { useRealtimeSync } from "../lib/useRealtimeSync";
import { mapWithConcurrency, retryTransientRequest } from "../lib/resilient-load";
import { getPositionForPreview,formatPositionAccuracy,MAX_GPS_ACCURACY_METERS } from "../lib/geolocation";
import {
 getAdminDashboard,getAdminDeliveries,getAdminReports,adminCreateProduct,adminCreateDeliveryZone,adminListDeliveryZones,adminUpdateDeliveryZone,adminArchiveDeliveryZone,
 adminCreateCourier,adminAssignCourier,adminUpdateOrderStatus,adminAdjustStock,getProductImageUploadUrl,
 adminUpdateProduct,adminArchiveProduct,getStorefrontSettings,getCoverImageUploadUrl,saveStorefrontCover,
 adminListCategories,adminUpsertCategory,adminArchiveCategory,adminListCustomers,getAdminFieldCouriers,
 adminListDailyRouteReports,adminGetDailyRouteReportDownloadUrl,adminGetDeliveryRoutePdfDownloadUrl,adminSaveStoreLocation,
 adminListStaff,adminAddStaff,adminUpdateStaff,adminRemoveStaff,
 adminListCoupons,adminUpsertCoupon,adminArchiveCoupon,adminAddProductImage,
 adminSetPrimaryProductImage,adminDeleteProductImage,adminGetProductStockHistory,
 adminReleaseExpiredReservations,adminListPayments,adminCreateRefund,adminUpdateRefund,
 getRefundProofUploadUrl,getRefundProofDownloadUrl,adminListNotifications,adminReconcilePendingPayments,
 getAdminStorefrontAnnouncement,getAnnouncementFlyerUploadUrl,saveStorefrontAnnouncement,adminDeleteStorefrontAnnouncement,
 searchProductImages,adminImportProductImage,
} from "../lib/commerce";
export const Route=createFileRoute("/admin")({component:AdminPage});
const money=new Intl.NumberFormat("fr-HT",{style:"currency",currency:"HTG"});
const emptyProduct={name:"",category:"",price:"",oldPrice:"",discountEndsAt:"",stock:"",lowStockThreshold:"5",description:"",imageUrl:"",imageKey:"",imageAttribution:"",sku:"",isActive:true};
const ADMIN_TABS=[
 {id:"overview",label:"Vue d'ensemble"},{id:"products",label:"Produits"},{id:"orders",label:"Commandes"},
 {id:"delivery",label:"Livraisons"},{id:"field",label:"Mes livreurs sur le terrain"},{id:"team",label:"Équipe"},{id:"customers",label:"Clients"},
 {id:"payments",label:"Paiements"},{id:"promotions",label:"Promotions"},{id:"inventory",label:"Inventaire"},
 {id:"announcement",label:"Annonce"},{id:"notifications",label:"Notifications"},{id:"reports",label:"Rapports"},{id:"settings",label:"Paramètres"},
];
const emptyZone={name:"",department:"",city:"Cap-Haïtien",area:"",fee:"",freeFrom:"",minDays:"1",maxDays:"3",isActive:true};
const emptyCourier={email:"",displayName:"",phone:"",employmentType:"mandated"};
const emptyStaff={email:"",displayName:"",phone:"",staffRole:"fulfillment"};
const emptyCategory={name:"",slug:"",description:"",imageUrl:"",sortOrder:"0",isActive:true};
const emptyCoupon={code:"",discountType:"percent",discountValue:"10",minimumOrder:"0",maxUses:"",startsAt:"",endsAt:"",isActive:true};

function courierMapEmbedUrl(courier){
 if(!courier||courier.latitude==null||courier.longitude==null)return "";
 const latitude=Number(courier.latitude),longitude=Number(courier.longitude),span=0.008;
 if(!Number.isFinite(latitude)||!Number.isFinite(longitude))return "";
 return "https://www.openstreetmap.org/export/embed.html?bbox="+
  [longitude-span,latitude-span,longitude+span,latitude+span].map(value=>value.toFixed(5)).join("%2C")+
  "&layer=mapnik&marker="+latitude+","+longitude;
}

function storeLocationEmbedUrl(location,accuracyMeters){
 if(!location||location.latitude==null||location.longitude==null)return "";
 const latitude=Number(location.latitude),longitude=Number(location.longitude);
 if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180)return "";
 const accuracy=Number(accuracyMeters);
 const span=Math.min(0.25,Math.max(0.006,Number.isFinite(accuracy)&&accuracy>0?accuracy/111000:0.006));
 return "https://www.openstreetmap.org/export/embed.html?bbox="+
  [longitude-span,latitude-span,longitude+span,latitude+span].map(value=>value.toFixed(5)).join("%2C")+
  "&layer=mapnik&marker="+latitude+","+longitude;
}

function AdminPage(){
 const navigate=useNavigate();
 const [data,setData]=useState(null),[deliveries,setDeliveries]=useState([]),[reports,setReports]=useState(null),[deliveryZones,setDeliveryZones]=useState([]),[editingZoneId,setEditingZoneId]=useState("");
 const [categories,setCategories]=useState([]),[customers,setCustomers]=useState([]),[coupons,setCoupons]=useState([]),[staff,setStaff]=useState([]);
 const [payments,setPayments]=useState([]),[adminNotifications,setAdminNotifications]=useState([]);
 const [reconcileResult,setReconcileResult]=useState(null);
 const [newStaff,setNewStaff]=useState(emptyStaff);
 const [staffRoleDrafts,setStaffRoleDrafts]=useState({});
 const [message,setMessage]=useState("Chargement du tableau de bord…"),[busy,setBusy]=useState(false),[coverUrl,setCoverUrl]=useState("");
 const [loadWarning,setLoadWarning]=useState(false);
 const [product,setProduct]=useState(emptyProduct),[zone,setZone]=useState(emptyZone),[courier,setCourier]=useState(emptyCourier);
 const [editingProduct,setEditingProduct]=useState(null);
 const [category,setCategory]=useState(emptyCategory),[editingCategory,setEditingCategory]=useState("");
 const [coupon,setCoupon]=useState(emptyCoupon),[editingCoupon,setEditingCoupon]=useState("");
 const [history,setHistory]=useState([]),[historyProduct,setHistoryProduct]=useState("");
 const [activeTab,setActiveTab]=useState("overview");
 const [imageSearchResults,setImageSearchResults]=useState([]),[imageSearchBusy,setImageSearchBusy]=useState(false),[selectedImageId,setSelectedImageId]=useState("");
 const [productCode,setProductCode]=useState("");
 const [codeLookupBusy,setCodeLookupBusy]=useState(false);
 const [fieldCouriers,setFieldCouriers]=useState([]),[selectedFieldCourier,setSelectedFieldCourier]=useState(""),[fieldLoading,setFieldLoading]=useState(false),[fieldError,setFieldError]=useState("");
 const [dailyRouteReports,setDailyRouteReports]=useState([]),[dailyRouteReportError,setDailyRouteReportError]=useState("");
 const [storeLocation,setStoreLocation]=useState({label:"Lama Market",latitude:"",longitude:""}),[storeLocationBusy,setStoreLocationBusy]=useState(false),[storeLocationCaptureNote,setStoreLocationCaptureNote]=useState("");
 const [storeLocationAccuracy,setStoreLocationAccuracy]=useState(null);
 const [storeAnnouncements,setStoreAnnouncements]=useState([]);
 const [storeAnnouncement,setStoreAnnouncement]=useState({id:"",text:"",flyerUrl:"",isActive:false});
 const [editingAnnouncementId,setEditingAnnouncementId]=useState("");
 const [announcementEditorInitialized,setAnnouncementEditorInitialized]=useState(false);

 const loadRequestRef=useRef(null),loadQueuedRef=useRef(false);
 async function load(){
  if(loadRequestRef.current){
   loadQueuedRef.current=true;
   return loadRequestRef.current;
  }
  const request=(async()=>{
   try{
    const token=await getAccessToken();
    const requests=[
     ["dashboard","tableau de bord",()=>getAdminDashboard({data:{token}})],
     ["deliveries","livraisons",()=>getAdminDeliveries({data:{token}})],
     ["reports","rapports",()=>getAdminReports({data:{token}})],
     ["appearance","paramètres de boutique",()=>getStorefrontSettings()],
     ["announcement","annonce de la boutique",()=>getAdminStorefrontAnnouncement({data:{token}})],
     ["categories","catégories",()=>adminListCategories({data:{token}})],
     ["customers","clients",()=>adminListCustomers({data:{token}})],
     ["coupons","promotions",()=>adminListCoupons({data:{token}})],
     ["staff","équipe",()=>adminListStaff({data:{token}})],
     ["zones","zones de livraison",()=>adminListDeliveryZones({data:{token}})],
     ["payments","paiements",()=>adminListPayments({data:{token}})],
     ["notifications","notifications",()=>adminListNotifications({data:{token}})],
    ];
    const results=await mapWithConcurrency(requests,async([key,label,run])=>{
     try{return {key,label,value:await retryTransientRequest(run),error:null};}
     catch(error){return {key,label,error};}
    },2);
    const byKey=Object.fromEntries(results.map(result=>[result.key,result]));
    const failures=results.filter(result=>result.error);
    const sessionFailure=failures.find(result=>result.error?.status===401);
    if(sessionFailure){
     await navigate({to:"/auth",replace:true});
     return;
    }
    const isReady=key=>byKey[key]&&!byKey[key].error;
    const dashboardSectionErrors=isReady("dashboard")?(byKey.dashboard.value.sectionErrors||[]):[];
    if(isReady("dashboard")){
     const value=byKey.dashboard.value;
     setData(previous=>({
      ...value,
      stats:dashboardSectionErrors.includes("stats")?previous?.stats??null:value.stats,
      orders:dashboardSectionErrors.includes("orders")?previous?.orders??value.orders:value.orders,
      lowStock:dashboardSectionErrors.includes("lowStock")?previous?.lowStock??value.lowStock:value.lowStock,
      couriers:dashboardSectionErrors.includes("couriers")?previous?.couriers??value.couriers:value.couriers,
      products:dashboardSectionErrors.includes("products")?previous?.products??value.products:value.products,
      clientSectionErrors:failures.map(result=>result.key),
     }));
    }else if(!data&&results.some(result=>!result.error&&result.key!=="appearance")){
     // Another protected ADM endpoint has verified the role. Keep the workspace
     // navigable even if the summary request alone failed.
     setData({
      stats:null,orders:[],lowStock:[],couriers:[],products:[],
      sectionErrors:["stats","orders","lowStock","couriers","products"],
      clientSectionErrors:failures.map(result=>result.key),
     });
    }
    if(isReady("deliveries"))setDeliveries(byKey.deliveries.value);
    const reportSectionErrors=isReady("reports")?(byKey.reports.value.sectionErrors||[]):[];
    if(isReady("reports")){
     const nextReports=byKey.reports.value;
     setReports(previous=>({
      ...nextReports,
      summary:reportSectionErrors.includes("summary")?previous?.summary??nextReports.summary:nextReports.summary,
      daily:reportSectionErrors.includes("daily")?previous?.daily??nextReports.daily:nextReports.daily,
      topProducts:reportSectionErrors.includes("topProducts")?previous?.topProducts??nextReports.topProducts:nextReports.topProducts,
      paymentMethods:reportSectionErrors.includes("paymentMethods")?previous?.paymentMethods??nextReports.paymentMethods:nextReports.paymentMethods,
      stock:reportSectionErrors.includes("stock")?previous?.stock??nextReports.stock:nextReports.stock,
     }));
    }
    if(isReady("appearance")){
     const appearance=byKey.appearance.value;
     setCoverUrl(appearance.heroCoverUrl||"");
     setStoreLocation(appearance.storeLocation?{label:appearance.storeLocation.label||"Lama Market",latitude:String(appearance.storeLocation.latitude),longitude:String(appearance.storeLocation.longitude)}:{label:"Lama Market",latitude:"",longitude:""});
     setStoreLocationAccuracy(null);
    }
    if(isReady("announcement")){
     const savedAnnouncements=Array.isArray(byKey.announcement.value)?byKey.announcement.value:[];
     setStoreAnnouncements(savedAnnouncements);
     if(!announcementEditorInitialized&&savedAnnouncements.length){
      setStoreAnnouncement(savedAnnouncements[0]);
      setEditingAnnouncementId(savedAnnouncements[0].id||"");
     }
     setAnnouncementEditorInitialized(true);
    }
     if(isReady("categories"))setCategories(byKey.categories.value);
    if(isReady("customers"))setCustomers(byKey.customers.value);
    if(isReady("coupons"))setCoupons(byKey.coupons.value);
    if(isReady("staff"))setStaff(byKey.staff.value);
    if(isReady("zones"))setDeliveryZones(byKey.zones.value);
    if(isReady("payments"))setPayments(byKey.payments.value);
    if(isReady("notifications"))setAdminNotifications(byKey.notifications.value);

    const dashboardLabels={stats:"indicateurs",orders:"commandes récentes",lowStock:"stocks",couriers:"livreurs",products:"catalogue"};
    const reportLabels={summary:"résumé des ventes",daily:"historique journalier",topProducts:"produits les plus vendus",paymentMethods:"moyens de paiement",stock:"rapport des stocks"};
    const problems=[
     ...failures.map(result=>result.label),
     ...dashboardSectionErrors.map(key=>dashboardLabels[key]||key),
     ...reportSectionErrors.map(key=>"rapports : "+(reportLabels[key]||key)),
    ];
    if(problems.length){
     const denied=failures.filter(result=>result.error?.status===403);
     if(denied.length){
      setMessage("L'accès à certaines données ADM a été refusé. Vérifiez les autorisations du compte utilisé ; les données déjà chargées restent affichées.");
     }else if(!isReady("dashboard")&&!data&&!results.some(result=>!result.error&&result.key!=="appearance")){
      setMessage("La connexion aux données de gestion est momentanément indisponible. Aucune commande ni modification n'a été supprimée. Réessayez sans vous déconnecter.");
     }else{
      setMessage("Certaines données sont momentanément indisponibles ("+[...new Set(problems)].join(", ")+"). Les sections opérationnelles déjà chargées restent accessibles.");
     }
     setLoadWarning(true);
    }else{
     setMessage("");
     setLoadWarning(false);
    }
   }catch(error){
    const reason=String(error?.message||"");
    if(error?.status===401||/connexion n'est plus active|session expirée|connectez-vous pour continuer/i.test(reason)){
     await navigate({to:"/auth",replace:true});
     return;
    }
    setMessage(data
     ?"La dernière actualisation n'a pas abouti. Les données déjà affichées restent disponibles ; réessayez."
     :"La connexion aux données de gestion est momentanément indisponible. Aucune commande ni modification n'a été supprimée. Réessayez sans vous déconnecter.");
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
 useRealtimeSync(load);
 useEffect(()=>{
  if(activeTab!=="field")return undefined;
  let alive=true;
  const refresh=async(silent=false)=>{
   if(!silent)setFieldLoading(true);
   try{
    const token=await getAccessToken();
    const rows=await getAdminFieldCouriers({data:{token}});
    if(!alive)return;
    setFieldCouriers(rows);
    setSelectedFieldCourier(current=>rows.some(row=>row.courier_id===current)?current:(rows[0]?.courier_id||""));
    setFieldError("");
   }catch(error){
    if(alive)setFieldError(error.message||"Le suivi GPS est momentanément indisponible.");
   }finally{
    if(alive&&!silent)setFieldLoading(false);
   }
  };
  refresh();
  const timer=window.setInterval(()=>refresh(true),15000);
  return ()=>{alive=false;window.clearInterval(timer);};
 },[activeTab]);
 useEffect(()=>{
  if(activeTab!=="field")return undefined;
  let alive=true;
  (async()=>{
   try{
    const token=await getAccessToken();
    const rows=await adminListDailyRouteReports({data:{token}});
    if(alive){setDailyRouteReports(rows);setDailyRouteReportError("");}
   }catch(error){
    if(alive)setDailyRouteReportError(error.message||"L'archive GPS n'est pas encore disponible. Vérifiez les migrations Neon.");
   }
  })();
  return ()=>{alive=false;};
 },[activeTab]);
 async function downloadDailyRouteReport(reportDate){
  try{
   const token=await getAccessToken();
   const result=await adminGetDailyRouteReportDownloadUrl({data:{token,reportDate}});
   window.location.assign(result.url);
  }catch(error){
   setMessage(error.message||"Impossible d'ouvrir le rapport journalier GPS.");
  }
 }
 async function downloadDeliveryRoutePdf(routeReportId){
  try{
   const token=await getAccessToken();
   const result=await adminGetDeliveryRoutePdfDownloadUrl({data:{token,routeReportId}});
   window.location.assign(result.url);
  }catch(error){
   setMessage(error.message||"Impossible d'ouvrir le PDF du parcours.");
  }
 }
 async function act(fn,payload,success="Modification enregistrée."){
  setBusy(true);setMessage("");
  try{const token=await getAccessToken();await fn({data:{token,...payload}});setMessage(success);await load();return true;}
  catch(e){setMessage(e.message||"Opération impossible.");return false;}
  finally{setBusy(false);}
 }
 async function uploadImage(event){
  const file=event.target.files?.[0];if(!file)return;
  setBusy(true);setMessage("");
  try{
   const token=await getAccessToken();
   const signed=await getProductImageUploadUrl({data:{token,contentType:file.type,size:file.size}});
   const response=await fetch(signed.uploadUrl,{method:"PUT",headers:signed.headers,body:file});
   if(!response.ok)throw new Error("L'envoi de l'image a échoué.");
   setProduct(p=>({...p,imageUrl:signed.publicUrl,imageKey:signed.key,imageAttribution:""}));setImageSearchResults([]);
   setMessage("Image principale envoyée. Elle sera associée au produit à sa création.");
  }catch(e){setMessage(e.message||"Envoi impossible.");}
  finally{setBusy(false);event.target.value="";}
 }

 const lookupProductCode=async(rawCode)=>{
  const code=String(rawCode||"").trim();if(!code){setMessage("Saisissez ou scannez un code.");return;}
  setProductCode(code);setCodeLookupBusy(true);setMessage("");
  try{
   const response=await fetch("https://world.openfoodfacts.org/api/v2/product/"+encodeURIComponent(code)+".json?fields=product_name,brands,categories,quantity,ingredients_text,image_url,code");
   if(!response.ok)throw new Error("Aucune fiche produit trouvée pour ce code.");
   const result=await response.json();if(result.status!==1||!result.product)throw new Error("Aucune fiche trouvée. Complétez les champs et recherchez une photo.");
   const item=result.product,name=item.product_name?.trim();if(!name)throw new Error("La fiche ne contient pas de nom exploitable.");
   const categoryMatch=categories.find(c=>c.is_active&&String(item.categories||"").toLowerCase().includes(c.name.toLowerCase()));
   setProduct(current=>({...current,name,description:[item.brands,item.quantity,item.ingredients_text].filter(Boolean).join(" · ").slice(0,1200),sku:code,category:categoryMatch?.slug||current.category,imageUrl:item.image_url||current.imageUrl,imageKey:"",imageAttribution:item.image_url?"Image issue de la fiche Open Food Facts · vérifier la correspondance":""}));
   setImageSearchResults([]);setMessage("Fiche trouvée dans Open Food Facts. Vérifiez les informations et la photo avant publication.");
  }catch(error){setMessage(error.message||"Recherche du code impossible.");}finally{setCodeLookupBusy(false);}
 };
 async function searchImages(){
  const query=product.name.trim();
  if(query.length<2){setMessage("Saisissez d'abord le nom du produit.");return;}
  setImageSearchBusy(true);setMessage("");setImageSearchResults([]);
  try{
   const token=await getAccessToken();
   const result=await searchProductImages({data:{token,query}});
   setImageSearchResults(result.results||[]);
   if(!result.results?.length)setMessage("Aucune image adaptée trouvée. Essayez un nom plus précis ou importez votre propre photo.");
  }catch(error){setMessage(error.message||"Recherche d'images impossible.");}
  finally{setImageSearchBusy(false);}
 }
 async function selectSearchImage(image){
  setSelectedImageId(image.id);setBusy(true);setMessage("");
  try{
   const token=await getAccessToken();
   const imported=await adminImportProductImage({data:{token,imageId:image.id}});
   setProduct(current=>({...current,imageUrl:imported.publicUrl,imageKey:imported.key,imageAttribution:imported.attribution||""}));
   setMessage("Photo importée dans le stockage Lama Market. Vérifiez qu'elle correspond bien à la marque et à la variante du produit.");
  }catch(error){setMessage(error.message||"Impossible d'importer cette image.");}
  finally{setBusy(false);setSelectedImageId("");}
 }
 async function uploadGalleryImage(event,productId){
  const file=event.target.files?.[0];if(!file)return;
  setBusy(true);setMessage("");
  try{
   const token=await getAccessToken();
   const signed=await getProductImageUploadUrl({data:{token,contentType:file.type,size:file.size}});
   const response=await fetch(signed.uploadUrl,{method:"PUT",headers:signed.headers,body:file});
   if(!response.ok)throw new Error("Le transfert de l'image a échoué.");
   await adminAddProductImage({data:{token,productId,storageKey:signed.key,altText:file.name,isPrimary:false}});
   setMessage("Image ajoutée à la galerie du produit.");await load();
  }catch(e){setMessage(e.message||"Ajout de l'image impossible.");}
  finally{setBusy(false);event.target.value="";}
 }
 async function uploadCover(event){
  const file=event.target.files?.[0];if(!file)return;
  if(!["image/gif","image/png","image/jpeg","image/webp"].includes(file.type)){setMessage("Choisissez un PNG, JPG, WebP ou GIF.");event.target.value="";return;}
  setBusy(true);setMessage("");
  try{
   const token=await getAccessToken();
   const signed=await getCoverImageUploadUrl({data:{token,contentType:file.type,size:file.size}});
   const response=await fetch(signed.uploadUrl,{method:"PUT",headers:signed.headers,body:file});
   if(!response.ok)throw new Error("Le transfert de la couverture vers Neon a échoué.");
   const saved=await saveStorefrontCover({data:{token,publicUrl:signed.publicUrl}});
   setCoverUrl(saved.heroCoverUrl);setMessage("La couverture est publiée.");
  }catch(e){setMessage(e.message||"Import de la couverture impossible.");}
  finally{setBusy(false);event.target.value="";}
 }
 async function uploadAnnouncementFlyer(event){
   const file=event.target.files?.[0];if(!file)return;
   if(!["image/gif","image/png","image/jpeg","image/webp"].includes(file.type)){
    setMessage("Le flyer doit être un PNG, JPG, WebP ou GIF.");event.target.value="";return;
   }
   if(file.size>5*1024*1024){setMessage("Le flyer doit peser 5 Mo maximum.");event.target.value="";return;}
   setBusy(true);setMessage("");
   try{
    const token=await getAccessToken();
    const signed=await getAnnouncementFlyerUploadUrl({data:{token,contentType:file.type,size:file.size}});
    const response=await fetch(signed.uploadUrl,{method:"PUT",headers:signed.headers,body:file});
    if(!response.ok)throw new Error("Le transfert du flyer a échoué.");
    setStoreAnnouncement(current=>({...current,flyerUrl:signed.publicUrl}));
    setMessage("Flyer chargé. Enregistrez ensuite l’annonce pour publier vos modifications.");
   }catch(error){setMessage(error.message||"Import du flyer impossible.");}
   finally{setBusy(false);event.target.value="";}
  }
  function startNewAnnouncement(){
   setEditingAnnouncementId("");
   setStoreAnnouncement({id:"",text:"",flyerUrl:"",isActive:false});
  }
  function editStoreAnnouncement(announcement){
   setEditingAnnouncementId(announcement.id||"");
   setStoreAnnouncement({...announcement});
  }
  async function toggleStoreAnnouncement(announcement){
   const next=storeAnnouncements.map(item=>item.id===announcement.id?{...item,isActive:!item.isActive}:item);
   const ok=await act(saveStorefrontAnnouncement,{announcements:next},announcement.isActive?"Annonce retirée de l’accueil.":"Annonce publiée.");
   if(ok){
    setStoreAnnouncements(next);
    if(editingAnnouncementId===announcement.id){
     setStoreAnnouncement(current=>({...current,isActive:!announcement.isActive}));
    }
   }
  }

  async function deleteStoreAnnouncement(announcement){
   const confirmed=window.confirm("Supprimer définitivement cette annonce et son flyer du stockage ? Cette action est irréversible.");
   if(!confirmed)return;
   setBusy(true);setMessage("");
   try{
    const token=await getAccessToken();
    const result=await adminDeleteStorefrontAnnouncement({data:{token,announcementId:announcement.id}});
    setStoreAnnouncements(result.announcements||storeAnnouncements.filter(item=>item.id!==announcement.id));
    if(editingAnnouncementId===announcement.id)startNewAnnouncement();
    setMessage(result.flyerDeleted
     ?"Annonce et flyer supprimés. L’espace de stockage du flyer est libéré."
     :"Annonce supprimée. Elle ne contenait aucun flyer à libérer.");
    await load();
   }catch(error){
    setMessage(error.message||"Impossible de supprimer cette annonce et son flyer.");
   }finally{setBusy(false);}
  }
  async function saveAnnouncement(event){
   event.preventDefault();
   const text=storeAnnouncement.text.trim();
   if(!text){setMessage("Rédigez le texte de l’annonce avant de l’enregistrer.");return;}
   if(storeAnnouncement.isActive&&!storeAnnouncement.flyerUrl){
    setMessage("Ajoutez un flyer avant de publier cette annonce.");
    return;
   }
   const id=editingAnnouncementId||storeAnnouncement.id||(
    window.crypto?.randomUUID?.()||("annonce-"+Date.now()+"-"+Math.random().toString(36).slice(2,8))
   );
   const saved={...storeAnnouncement,id,text};
   const next=editingAnnouncementId
    ?storeAnnouncements.map(item=>item.id===editingAnnouncementId?saved:item)
    :[...storeAnnouncements,saved];
   const ok=await act(saveStorefrontAnnouncement,{announcements:next},"Annonce enregistrée.");
   if(ok){
    setStoreAnnouncements(next);
    setStoreAnnouncement(saved);
    setEditingAnnouncementId(id);
   }
  }
    async function captureStoreLocation(){
  setStoreLocationBusy(true);
  setStoreLocationAccuracy(null);
  setStoreLocationCaptureNote("Localisation active : les coordonnées et l'aperçu se mettront à jour dès réception du premier relevé GPS…");
  try{
   const position=await getPositionForPreview({
    onPosition:(reading)=>{
     const latitude=Number(reading.coords.latitude),longitude=Number(reading.coords.longitude);
     setStoreLocation(current=>({...current,latitude:String(latitude),longitude:String(longitude)}));
     setStoreLocationAccuracy(Number(reading.coords.accuracy));
     setStoreLocationCaptureNote("Aperçu GPS actualisé ("+formatPositionAccuracy(reading.coords.accuracy)+"). Recherche d'une meilleure précision…");
    },
   });
   const latitude=Number(position.coords.latitude),longitude=Number(position.coords.longitude);
   if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180){
    throw new Error("La position GPS reçue est invalide.");
   }
   const accuracy=Number(position.coords.accuracy);
   setStoreLocation(current=>({...current,latitude:String(latitude),longitude:String(longitude)}));
   setStoreLocationAccuracy(accuracy);
   setStoreLocationCaptureNote(
    accuracy<=MAX_GPS_ACCURACY_METERS
     ?"Position GPS capturée ("+formatPositionAccuracy(accuracy)+"). Vérifiez le point sur la carte, puis enregistrez."
     :"Aperçu actualisé, mais la position reste approximative ("+formatPositionAccuracy(accuracy)+"). Ajustez le point ou confirmez explicitement avant l'enregistrement.",
   );
  }catch(error){
   setStoreLocationCaptureNote(error.message||"Impossible de lire la position GPS.");
  }finally{setStoreLocationBusy(false);}
 }
 function updateStoreLocationCoordinate(field,value){
  setStoreLocation(current=>({...current,[field]:value}));
  setStoreLocationAccuracy(null);
  setStoreLocationCaptureNote("Coordonnées modifiées manuellement. Vérifiez le point sur la carte avant l'enregistrement.");
 }
 async function saveStoreLocation(event){
  event.preventDefault();
  const latitude=Number(storeLocation.latitude),longitude=Number(storeLocation.longitude);
  if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180){
   setMessage("Saisissez ou capturez des coordonnées valides avant d'enregistrer.");
   return;
  }
  if(storeLocationAccuracy!==null&&storeLocationAccuracy>MAX_GPS_ACCURACY_METERS){
   const confirmed=window.confirm(
    "La dernière position GPS reste approximative ("+formatPositionAccuracy(storeLocationAccuracy)+"). Vérifiez le point sur la carte. Enregistrer malgré cette incertitude ?",
   );
   if(!confirmed)return;
  }
  await act(adminSaveStoreLocation,{label:storeLocation.label,latitude,longitude},"Position officielle de Lama Market enregistrée.");
 }
 async function createProduct(e){
  e.preventDefault();
  const ok=await act(adminCreateProduct,{...product,price:Number(product.price),oldPrice:product.oldPrice===""?null:Number(product.oldPrice),stock:Number(product.stock),lowStockThreshold:Number(product.lowStockThreshold),imageKey:product.imageKey,imageAttribution:product.imageAttribution},"Produit créé.");
  if(ok)setProduct({...emptyProduct,category:categories.find(c=>c.is_active)?.slug||""});
 }
 function editProduct(p){
  const activeCategory=categories.some(category=>category.slug===p.category&&category.is_active);
  const discountDate=p.discount_ends_at?new Date(p.discount_ends_at):null;
  setEditingProduct({
   productId:p.id,
   name:p.name||"",
   category:activeCategory?p.category:"",
   price:String(p.price??""),
   oldPrice:p.old_price==null?"":String(p.old_price),
   discountEndsAt:discountDate&&!Number.isNaN(discountDate.getTime())?new Date(discountDate.getTime()-discountDate.getTimezoneOffset()*60000).toISOString().slice(0,16):"",
   description:p.description||"",
   imageUrl:p.image_url||"",
   lowStockThreshold:String(p.low_stock_threshold??5),
   isActive:p.is_active!==false,
   currentStock:p.stock??0,
   currentSku:p.sku||"",
  });
  setMessage("");
 }
 async function saveProductChanges(event){
  event.preventDefault();
  if(!editingProduct)return;
  const oldPrice=editingProduct.oldPrice.trim()===""?null:Number(editingProduct.oldPrice);
  const discountEndsAt=editingProduct.discountEndsAt?new Date(editingProduct.discountEndsAt).toISOString():null;
  const ok=await act(adminUpdateProduct,{
   productId:editingProduct.productId,
   name:editingProduct.name.trim(),
   category:editingProduct.category,
   price:Number(editingProduct.price),
   oldPrice,
   discountEndsAt,
   description:editingProduct.description,
   imageUrl:editingProduct.imageUrl,
   isActive:editingProduct.isActive,
   lowStockThreshold:Number(editingProduct.lowStockThreshold),
  },"Produit modifié.");
  if(ok)setEditingProduct(null);
 }
 async function saveZone(e){
  e.preventDefault();
  const payload={...zone,fee:Number(zone.fee),freeFrom:zone.freeFrom===""?null:Number(zone.freeFrom),minDays:Number(zone.minDays),maxDays:Number(zone.maxDays)};
  const ok=editingZoneId
    ? await act(adminUpdateDeliveryZone,{...payload,zoneId:editingZoneId},"Zone de livraison modifiée.")
    : await act(adminCreateDeliveryZone,payload,"Zone de livraison créée.");
  if(ok){setZone(emptyZone);setEditingZoneId("");}
 }
 async function createCourier(e){e.preventDefault();const ok=await act(adminCreateCourier,courier);if(ok)setCourier(emptyCourier);}
 async function createStaff(e){
  e.preventDefault();
  const ok=await act(adminAddStaff,newStaff,"Membre ajouté à l'équipe. Ses anciennes sessions ont été révoquées ; une reconnexion est nécessaire.");
  if(ok)setNewStaff(emptyStaff);
 }
 async function updateStaff(person,changes){
  if(changes.isActive===false && person.is_active && !window.confirm("Bloquer l'accès de "+person.display_name+" ? Toutes ses sessions Lama Market seront révoquées. La personne devra se reconnecter après une éventuelle réactivation."))return;
  const role=changes.staffRole??person.staff_role;
  const isActive=changes.isActive??person.is_active;
  const ok=await act(adminUpdateStaff,{userId:person.user_id,staffRole:role,isActive},"Responsabilité et accès mis à jour. Toutes les sessions de ce membre ont été révoquées ; une reconnexion est nécessaire.");
  if(ok && changes.staffRole)setStaffRoleDrafts(current=>{const next={...current};delete next[person.user_id];return next;});
 }
 async function removeStaff(person){
  if(!window.confirm("Retirer "+person.display_name+" de l'équipe Lama Market ? Son accès d'équipe sera révoqué. Son compte client, ses commandes et son historique seront conservés."))return;
  const ok=await act(adminRemoveStaff,{userId:person.user_id},"Membre retiré de l'équipe. Son compte et ses données historiques sont conservés.");
  if(ok)setStaffRoleDrafts(current=>{const next={...current};delete next[person.user_id];return next;});
 }
 async function saveCategory(e){
  e.preventDefault();const ok=await act(adminUpsertCategory,{...category,originalSlug:editingCategory||undefined,sortOrder:Number(category.sortOrder)},"Catégorie enregistrée.");
  if(ok){setCategory(emptyCategory);setEditingCategory("");}
 }
 async function saveCoupon(e){
  e.preventDefault();const ok=await act(adminUpsertCoupon,{...coupon,couponId:editingCoupon||undefined,discountValue:Number(coupon.discountValue),minimumOrder:Number(coupon.minimumOrder),maxUses:coupon.maxUses===""?null:Number(coupon.maxUses),startsAt:coupon.startsAt||null,endsAt:coupon.endsAt||null},"Promotion enregistrée.");
  if(ok){setCoupon(emptyCoupon);setEditingCoupon("");}
 }
 async function reconcilePayments(){
  setBusy(true);setMessage("");setReconcileResult(null);
  try{
   const token=await getAccessToken();
   const result=await adminReconcilePendingPayments({data:{token,limit:50}});
   setReconcileResult(result);
   setMessage(result.skipped ? result.message : `Vérification terminée : ${result.scanned} paiement(s), ${result.confirmed} confirmé(s), ${result.pending} en attente, ${result.errors} erreur(s).`);
   await load();
  }catch(e){setMessage(e.message||"Impossible de vérifier les paiements.");}
  finally{setBusy(false);}
 }
 async function requestRefund(paymentId,amount,reason){
  return act(adminCreateRefund,{paymentId,amount:Number(amount),reason,idempotencyKey:crypto.randomUUID()},"Demande de remboursement enregistrée. Son paiement reste à effectuer manuellement.");
 }
 async function updateRefund(refundId,status,externalReference,proofStorageKey){
  return act(adminUpdateRefund,{refundId,status,externalReference,proofStorageKey},"Statut du remboursement enregistré.");
 }
 async function uploadRefundProof(refundId,file){
  if(!file)throw new Error("Sélectionnez un justificatif.");
  const token=await getAccessToken();
  const signed=await getRefundProofUploadUrl({data:{token,refundId,contentType:file.type,size:file.size}});
  const response=await fetch(signed.uploadUrl,{method:"PUT",headers:signed.headers,body:file});
  if(!response.ok)throw new Error("L'envoi du justificatif a échoué.");
  return signed.key;
 }
 async function viewRefundProof(refundId){
  const token=await getAccessToken();
  const result=await getRefundProofDownloadUrl({data:{token,refundId}});
  window.open(result.url,"_blank","noopener,noreferrer");
 }
 function exportCsv(filename,rows,columns){
  const quote=value=>'"'+String(value??"").replace(/"/g,'""')+'"';
  const csv=[columns.map(col=>quote(col.label)).join(","),...rows.map(row=>columns.map(col=>quote(col.get(row))).join(","))].join("\r\n");
  const blob=new Blob(["\\uFEFF",csv],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob),link=document.createElement("a");
  link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
 }
 async function showStockHistory(p){
  setHistoryProduct(p.id);setHistory([]);
  try{const token=await getAccessToken();setHistory(await adminGetProductStockHistory({data:{token,productId:p.id}}));}
  catch(e){setMessage(e.message);}
 }
 async function releaseExpired(){
  const ok=await act(adminReleaseExpiredReservations,{},"Réservations expirées contrôlées.");
  if(ok)await load();
 }

 const selectedFieldCourierData=fieldCouriers.find(row=>row.courier_id===selectedFieldCourier)||null;
 return <main className="commerce-page">
  <header className="commerce-header admin-workspace-header"><strong className="commerce-brand"><img src="/images/lama-market-logo.svg" alt="" aria-hidden="true"/>Administration Lama Market</strong><span className="admin-workspace-label">Espace de gestion</span></header>
  <div className="commerce-container">
   <div className="commerce-title"><span>GESTION DE LA BOUTIQUE</span><h1>Tableau de bord</h1><p>Catalogue, commandes, clients, équipe, livreurs, promotions et stocks.</p></div>
   {message&&<div className="form-message admin-notice" role="status"><span>{message}</span>{loadWarning&&<button type="button" className="text-button" onClick={()=>void load()} disabled={busy}>Réessayer</button>}</div>}
   {data&&<nav className="admin-tabs" aria-label="Navigation du tableau de bord">
    {ADMIN_TABS.map(tab=><button key={tab.id} type="button" className={activeTab===tab.id?"admin-tab-button active":"admin-tab-button"} aria-current={activeTab===tab.id?"page":undefined} onClick={()=>setActiveTab(tab.id)}>{tab.label}</button>)}
   </nav>}
   {data&&<>
    {((!data.sectionErrors?.includes("products")&&!data.clientSectionErrors?.includes("dashboard")&&!data.products.length) || (!data.clientSectionErrors?.includes("zones")&&!deliveryZones.some(zone=>zone.is_active && zone.rate_is_active!==false)))&&<section className="commerce-panel" data-admin-panel="overview" hidden={activeTab!=="overview"}>
     <span className="section-kicker">MISE EN SERVICE</span>
     <h2>Préparer l’ouverture de la boutique</h2>
     <p className="muted-note">Lama Market fonctionne comme un seul magasin. Les commandes ne deviennent disponibles qu’avec un catalogue réel et une tarification de livraison vérifiée.</p>
     <ol className="store-setup-list">
      {!data.sectionErrors?.includes("products")&&!data.clientSectionErrors?.includes("dashboard")&&!data.products.length&&<li><strong>Ajouter les premiers produits.</strong> Saisissez les articles réellement vendus, leur prix en HTG, leur stock réel et leurs photos.</li>}
      {!deliveryZones.some(zone=>zone.is_active && zone.rate_is_active!==false)&&<li><strong>Configurer la livraison.</strong> Ajoutez les villes et quartiers desservis avec les frais réellement pratiqués et les délais annoncés.</li>}
      <li><strong>Paiement.</strong> Le paiement à la livraison est disponible. MonCash et NatCash restent désactivés jusqu’à la configuration des accès marchands et de leurs API officielles.</li>
     </ol>
    </section>}
    <section className="commerce-panel admin-cover-panel" data-admin-panel="settings" hidden={activeTab!=="settings"}>
     <div className="admin-cover-heading"><div><h2>Image de couverture de la boutique</h2><p>PNG, JPG, WebP ou GIF · 5 Mo maximum.</p></div>{coverUrl&&<span className="cover-current-label">Couverture configurée</span>}</div>
     {coverUrl&&<img className="admin-cover-preview" src={coverUrl} alt="Aperçu de la couverture actuelle"/>}
     <label>Choisir l’image de couverture<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={uploadCover} disabled={busy}/></label>
    </section>
    <section className="commerce-panel" data-admin-panel="settings" hidden={activeTab!=="settings"}>
      <div className="admin-cover-heading"><div><h2>Position officielle de Lama Market</h2><p>Capturez la position depuis l'appareil ADM : les coordonnées et la carte d'aperçu suivent immédiatement le relevé GPS. Les acheteurs utiliseront ensuite leur propre GPS pour obtenir l'itinéraire vers ce point.</p></div></div>
      <form className="account-form" onSubmit={saveStoreLocation}>
       <label>Nom du lieu<input value={storeLocation.label} maxLength={120} onChange={e=>setStoreLocation(current=>({...current,label:e.target.value}))} placeholder="Lama Market"/></label>
       <div className="address-actions">
        <button type="button" className="account-submit" disabled={storeLocationBusy} onClick={captureStoreLocation}>{storeLocationBusy?"Localisation en direct…":"Utiliser ma position GPS actuelle"}</button>
       </div>
       {storeLocationCaptureNote&&<p className="muted-note" role="status" aria-live="polite">{storeLocationCaptureNote}</p>}
       <div className="form-two">
        <label>Latitude<input type="number" step="any" min="-90" max="90" required value={storeLocation.latitude} onChange={e=>updateStoreLocationCoordinate("latitude",e.target.value)}/></label>
        <label>Longitude<input type="number" step="any" min="-180" max="180" required value={storeLocation.longitude} onChange={e=>updateStoreLocationCoordinate("longitude",e.target.value)}/></label>
       </div>
       {storeLocationEmbedUrl(storeLocation,storeLocationAccuracy)&&<>
        <iframe key={storeLocation.latitude+","+storeLocation.longitude+","+String(storeLocationAccuracy??"")} className="store-location-admin-map" title="Aperçu GPS de la position choisie pour Lama Market" src={storeLocationEmbedUrl(storeLocation,storeLocationAccuracy)} loading="eager" referrerPolicy="no-referrer-when-downgrade"/>
        {storeLocationAccuracy!==null&&<p className="muted-note">Précision du dernier relevé : {formatPositionAccuracy(storeLocationAccuracy)}{storeLocationAccuracy>MAX_GPS_ACCURACY_METERS?" · position approximative, vérification nécessaire avant validation.":" · précision suffisante pour l'enregistrement."}</p>}
       </>}
       <button className="account-submit" disabled={busy||storeLocationBusy||!storeLocation.latitude||!storeLocation.longitude}>Enregistrer la position officielle</button>
      </form>
      <p className="muted-note">Conseil : capturez le GPS lorsque vous êtes physiquement à l'entrée de Lama Market. Vous pouvez ajuster les coordonnées manuellement avant l'enregistrement.</p>
     </section>
     <section className="commerce-panel admin-announcement-panel" data-admin-panel="announcement" hidden={activeTab!=="announcement"}>
      <div className="admin-cover-heading">
       <div>
        <h2>Annonces de la boutique</h2>
        <p>Publiez plusieurs annonces. Les annonces actives alternent discrètement sur l’accueil, à côté du bouton clair/sombre.</p>
       </div>
       <span className={storeAnnouncements.some(item=>item.isActive)?"cover-current-label":"staff-count"}>
        {storeAnnouncements.filter(item=>item.isActive).length} publiée(s) · {storeAnnouncements.length} au total
       </span>
      </div>
      <div className="admin-announcement-list">
       {storeAnnouncements.map((item,index)=><article className={"admin-announcement-item"+(editingAnnouncementId===item.id?" is-selected":"")} key={item.id}>
        {item.flyerUrl&&<img src={item.flyerUrl} alt="" loading="lazy"/>}
        <div className="admin-announcement-item-copy">
         <strong>{item.text||("Annonce "+(index+1))}</strong>
         <small>{item.isActive?"Visible sur l’accueil":"Masquée de l’accueil"}</small>
        </div>
        <div className="admin-announcement-item-actions">
         <button type="button" className="text-button" disabled={busy} onClick={()=>editStoreAnnouncement(item)}>Modifier</button>
         <button type="button" className="text-button" disabled={busy||(!item.isActive&&(!item.text||!item.flyerUrl))} onClick={()=>toggleStoreAnnouncement(item)}>{item.isActive?"Masquer":"Publier"}</button>
         <button type="button" className="text-button danger-action" disabled={busy} onClick={()=>deleteStoreAnnouncement(item)}>Supprimer</button>
        </div>
       </article>)}
       {!storeAnnouncements.length&&<p className="muted-note">Aucune annonce enregistrée. Créez la première annonce ci-dessous.</p>}
      </div>
      <div className="admin-announcement-editor-heading">
       <h3>{editingAnnouncementId?"Modifier l’annonce":"Nouvelle annonce"}</h3>
       <button type="button" className="text-button" disabled={busy} onClick={startNewAnnouncement}>+ Nouvelle annonce</button>
      </div>
      <form className="account-form" onSubmit={saveAnnouncement}>
       <label>Texte à afficher<textarea rows="3" maxLength="700" required value={storeAnnouncement.text} onChange={event=>setStoreAnnouncement(current=>({...current,text:event.target.value}))} placeholder="Rédigez votre message pour les visiteurs de Lama Market."/></label>
       <label>Choisir le flyer (PNG, JPG, WebP ou GIF · 5 Mo maximum)<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={uploadAnnouncementFlyer} disabled={busy}/></label>
       {storeAnnouncement.flyerUrl&&<img className="admin-announcement-flyer-preview" src={storeAnnouncement.flyerUrl} alt="Aperçu du flyer de l’annonce"/>}
       <label className="check-label"><input type="checkbox" checked={storeAnnouncement.isActive} onChange={event=>setStoreAnnouncement(current=>({...current,isActive:event.target.checked}))}/> Afficher cette annonce sur l’accueil de la boutique</label>
       <div className="admin-announcement-actions">
        <button className="account-submit" disabled={busy||!storeAnnouncement.text.trim()||(storeAnnouncement.isActive&&!storeAnnouncement.flyerUrl)}>{busy?"Enregistrement…":"Enregistrer l’annonce"}</button>
       </div>
      </form>
      <p className="muted-note">Les annonces masquées restent enregistrées. Une annonce publiée doit comporter un texte et un flyer.</p>
     </section>
<div className="admin-stat-grid" data-admin-panel="overview" hidden={activeTab!=="overview"}>
     <Stat label="Commandes" value={data.stats?.total_orders??"—"}/><Stat label="Commandes actives" value={data.stats?.active_orders??"—"}/>
     <Stat label="Recettes encaissées" value={data.stats?.revenue==null?"—":money.format(Number(data.stats.revenue))}/><Stat label="Alertes de stock" value={data.sectionErrors?.includes("lowStock")?"—":data.lowStock.length}/>
     <Stat label="Clients" value={data.clientSectionErrors?.includes("customers")?"—":customers.length}/><Stat label="Livreurs actifs" value={data.sectionErrors?.includes("couriers")?"—":data.couriers.filter(c=>c.is_active).length}/>
    </div>

    <section className="commerce-panel" data-admin-panel="products" hidden={activeTab!=="products"}>
     <h2>Créer un produit</h2>
     <form className="account-form" onSubmit={createProduct}>
      <div className="product-code-toolbar"><div><strong>Identifier le produit</strong><small>Scannez un QR code ou un code-barres. Les informations automatiques dépendent des catalogues disponibles.</small></div><ProductCodeScanner disabled={busy||codeLookupBusy} onCode={lookupProductCode}/></div>
      <div className="form-two"><label>Code produit / code-barres<input value={productCode} onChange={e=>setProductCode(e.target.value)} placeholder="EAN, UPC ou QR"/></label><button type="button" className="account-submit" disabled={busy||codeLookupBusy||!productCode.trim()} onClick={()=>lookupProductCode(productCode)}>{codeLookupBusy?"Recherche…":"Rechercher ce code"}</button></div>
      <div className="form-two"><label>Nom du produit<input required value={product.name} onChange={e=>{setProduct({...product,name:e.target.value});setImageSearchResults([]);}}/></label>
       <label>Catégorie<select required value={product.category} onChange={e=>setProduct({...product,category:e.target.value})}><option value="">Choisir une catégorie</option>{categories.filter(c=>c.is_active).map(c=><option key={c.slug} value={c.slug}>{c.name}</option>)}</select></label></div>
       <div className="product-image-search-toolbar">
        <div><strong>Vous n'avez pas de photo du produit ?</strong><small>Recherchez une image sous licence adaptée à un usage commercial. L'original est utilisé en secours si l'aperçu ne répond pas.</small></div>
        <button type="button" className="account-submit" disabled={imageSearchBusy||busy||product.name.trim().length<2} onClick={searchImages}>{imageSearchBusy?"Recherche…":"Rechercher une image libre"}</button>
       </div>
       <div className="product-image-inspiration">
        <div><strong>Inspiration Pinterest</strong><small>Explorez des présentations plus professionnelles pour vos fiches produit et votre boutique.</small></div>
        <div className="product-image-inspiration-links">
         <a href={`https://www.pinterest.com/search/pins/?q=${encodeURIComponent((product.name||"product") + " professional product photography")}`} target="_blank" rel="noopener noreferrer">Photos produit</a>
         <a href="https://www.pinterest.com/search/pins/?q=ecommerce%20product%20photography%20neutral%20background" target="_blank" rel="noopener noreferrer">Style e-commerce</a>
         <a href="https://www.pinterest.com/search/pins/?q=minimal%20luxury%20boutique%20product%20display" target="_blank" rel="noopener noreferrer">Boutique premium</a>
        </div>
        <small className="product-image-inspiration-note">Pinterest sert d'inspiration : les images d'un Pin peuvent être protégées. Pour publier un produit, utilisez une photo autorisée par son propriétaire ou une image dont la licence permet l'usage commercial.</small>
       </div>
      {imageSearchResults.length>0&&<div className="product-image-results" aria-label="Images trouvées">
       {imageSearchResults.map(image=><article className="product-image-result" key={image.id}>
        <img src={image.thumbnail} data-fallback={image.sourceImageUrl||""} onError={event=>{const element=event.currentTarget;const fallback=element.dataset.fallback;if(fallback&&element.src!==fallback){element.src=fallback;}else{element.style.visibility="hidden";}}} alt={image.title} loading="lazy"/>
        <div className="product-image-result-info"><strong>{image.title}</strong><small>{image.creator} · {image.license.toUpperCase()} {image.licenseVersion}</small>
         {image.sourceUrl&&<a href={image.sourceUrl} target="_blank" rel="noopener noreferrer">Voir la source originale</a>}
        </div>
        <button type="button" className="account-submit" disabled={busy} onClick={()=>selectSearchImage(image)}>{selectedImageId===image.id?"Importation…":"Sélectionner"}</button>
       </article>)}
      </div>}
      <p className="muted-note">Les photos trouvées peuvent être illustratives. Vérifiez la marque, le modèle, la couleur et la variante avant de publier le produit.</p>
      <div className="form-two"><label>Prix promotionnel / actuel (HTG)<input type="number" min="0" step="0.01" required value={product.price} onChange={e=>setProduct({...product,price:e.target.value})}/></label>
       <label>Prix normal (HTG, facultatif)<input type="number" min="0" step="0.01" value={product.oldPrice} onChange={e=>setProduct({...product,oldPrice:e.target.value})}/></label></div>
      <div className="form-two"><label>Fin de promotion<input type="datetime-local" value={product.discountEndsAt} onChange={e=>setProduct({...product,discountEndsAt:e.target.value})}/></label>
       <label>Référence / SKU<input value={product.sku} onChange={e=>setProduct({...product,sku:e.target.value})}/></label></div>
      <div className="form-two"><label>Stock initial<input type="number" min="0" required value={product.stock} onChange={e=>setProduct({...product,stock:e.target.value})}/></label>
       <label>Seuil d'alerte<input type="number" min="0" value={product.lowStockThreshold} onChange={e=>setProduct({...product,lowStockThreshold:e.target.value})}/></label></div>
      <label>Description<textarea value={product.description} onChange={e=>setProduct({...product,description:e.target.value})}/></label>
      <label>Image principale (JPG, PNG, WebP · 5 Mo max)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={uploadImage} disabled={busy}/></label>
      {product.imageUrl&&<img src={product.imageUrl} alt="Aperçu de la photo du produit" className="admin-image-preview"/>}
      {product.imageAttribution&&<small className="product-image-credit">{product.imageAttribution}</small>}
      <label>Ou URL d'image externe<input value={product.imageUrl} onChange={e=>setProduct({...product,imageUrl:e.target.value,imageKey:"",imageAttribution:""})}/></label>
      <label className="check-label"><input type="checkbox" checked={product.isActive} onChange={e=>setProduct({...product,isActive:e.target.checked})}/> Publier immédiatement</label>
      <button className="account-submit" disabled={busy||!categories.some(c=>c.slug===product.category&&c.is_active)}>Enregistrer le produit</button>
     </form>
    </section>

    <div className="admin-grid" data-admin-panel="delivery" hidden={activeTab!=="delivery"}>
     <section className="commerce-panel"><h2>Zones et frais de livraison</h2>
      <form className="account-form" onSubmit={saveZone}>
       <div className="form-two"><label>Nom de la zone<input required value={zone.name} onChange={e=>setZone({...zone,name:e.target.value})}/></label><label>Département<input value={zone.department} onChange={e=>setZone({...zone,department:e.target.value})}/></label></div>
       <div className="form-two"><label>Ville<input required value={zone.city} onChange={e=>setZone({...zone,city:e.target.value})}/></label><label>Quartier / zone<input value={zone.area} onChange={e=>setZone({...zone,area:e.target.value})}/></label></div>
       <div className="form-two"><label>Frais (HTG)<input type="number" min="0" step="0.01" required value={zone.fee} onChange={e=>setZone({...zone,fee:e.target.value})}/></label><label>Livraison gratuite à partir de (HTG)<input type="number" min="0" value={zone.freeFrom} onChange={e=>setZone({...zone,freeFrom:e.target.value})}/></label></div>
       <div className="form-two"><label>Délai min. jours<input type="number" min="0" value={zone.minDays} onChange={e=>setZone({...zone,minDays:e.target.value})}/></label><label>Délai max. jours<input type="number" min="1" value={zone.maxDays} onChange={e=>setZone({...zone,maxDays:e.target.value})}/></label></div>
       <label className="check-label"><input type="checkbox" checked={zone.isActive} onChange={e=>setZone({...zone,isActive:e.target.checked})}/> Zone active</label>
       <div className="address-actions"><button className="account-submit" disabled={busy}>{editingZoneId?"Enregistrer la zone":"Créer la zone"}</button>{editingZoneId&&<button type="button" className="text-button" onClick={()=>{setEditingZoneId("");setZone(emptyZone);}}>Annuler</button>}</div>
      </form>
      {deliveryZones.map(z=><div className="table-line" key={z.id}>
       <span><strong>{z.name}</strong><small>{z.department||""} · {z.city}{z.area?" · "+z.area:""} · {money.format(Number(z.fee||0))}{z.free_from!=null?" · Gratuit dès "+money.format(Number(z.free_from)):""} · {z.is_active&&z.rate_is_active?"Active":"Désactivée"}</small></span>
       <button className="text-button" onClick={()=>{setEditingZoneId(z.id);setZone({name:z.name,department:z.department||"",city:z.city,area:z.area||"",fee:String(z.fee??0),freeFrom:z.free_from==null?"":String(z.free_from),minDays:String(z.estimated_min_days??1),maxDays:String(z.estimated_max_days??3),isActive:z.is_active&&z.rate_is_active!==false});}}>Modifier</button>
       <button className="text-button" disabled={!z.is_active||busy} onClick={()=>act(adminArchiveDeliveryZone,{zoneId:z.id},"Zone de livraison désactivée.")}>Désactiver</button>
      </div>)}
      {!deliveryZones.length&&<p className="muted-note">Aucune zone configurée.</p>}
     </section>
     <section className="commerce-panel"><h2>Ajouter un livreur</h2><p className="muted-note">Le livreur doit d'abord créer son compte Lama Market. Son e-mail sera ensuite autorisé à accéder à son espace.</p>
      <form className="account-form" onSubmit={createCourier}>
       <label>E-mail du compte<input type="email" required value={courier.email} onChange={e=>setCourier({...courier,email:e.target.value})}/></label>
       <label>Nom affiché<input required value={courier.displayName} onChange={e=>setCourier({...courier,displayName:e.target.value})}/></label>
       <label>Téléphone<input required value={courier.phone} onChange={e=>setCourier({...courier,phone:e.target.value})}/></label>
       <label>Statut<select value={courier.employmentType} onChange={e=>setCourier({...courier,employmentType:e.target.value})}><option value="employee">Employé</option><option value="mandated">Mandaté</option></select></label>
       <button className="account-submit" disabled={busy}>Autoriser ce livreur</button>
      </form>
     </section>
    </div>

    <section className="commerce-panel" data-admin-panel="products" hidden={activeTab!=="products"}>
     <div className="staff-section-heading"><div><span className="section-kicker">TAXONOMIE</span><h2>Catégories du catalogue</h2></div><span className="staff-count">{categories.length}</span></div>
     <form className="account-form" onSubmit={saveCategory}>
      <div className="form-two"><label>Nom de la catégorie<input required value={category.name} onChange={e=>setCategory({...category,name:e.target.value})}/></label><label>Identifiant / slug<input value={category.slug} onChange={e=>setCategory({...category,slug:e.target.value})} placeholder="Créé automatiquement si vide"/></label></div>
      <label>Description<textarea value={category.description} onChange={e=>setCategory({...category,description:e.target.value})}/></label>
      <div className="form-two"><label>Ordre d'affichage<input type="number" value={category.sortOrder} onChange={e=>setCategory({...category,sortOrder:e.target.value})}/></label><label>Image de catégorie (URL)<input value={category.imageUrl} onChange={e=>setCategory({...category,imageUrl:e.target.value})}/></label></div>
      <label className="check-label"><input type="checkbox" checked={category.isActive} onChange={e=>setCategory({...category,isActive:e.target.checked})}/> Catégorie active</label>
      <div className="address-actions"><button className="account-submit" disabled={busy}>{editingCategory?"Enregistrer la catégorie":"Ajouter la catégorie"}</button>{editingCategory&&<button type="button" className="text-button" onClick={()=>{setEditingCategory("");setCategory(emptyCategory);}}>Annuler</button>}</div>
     </form>
     {categories.map(c=><div className="table-line" key={c.slug}><span><strong>{c.name}</strong><small> · {c.slug} · {c.product_count} produit(s) · {c.is_active?"Active":"Masquée"}</small></span><button className="text-button" onClick={()=>{setEditingCategory(c.slug);setCategory({name:c.name,slug:c.slug,description:c.description||"",imageUrl:c.image_url||"",sortOrder:String(c.sort_order),isActive:c.is_active});}}>Modifier</button><button className="text-button" disabled={busy||Number(c.product_count)>0&&c.is_active} onClick={()=>act(adminArchiveCategory,{slug:c.slug},"Catégorie masquée.")}>Masquer</button></div>)}
    </section>

    <section className="commerce-panel" data-admin-panel="products" hidden={activeTab!=="products"}>
     <h2>Catalogue et galeries produits</h2>
     {data.products.map(p=><article className="admin-product-card" key={p.id}>
      <div className="admin-product-line">{p.image_url?<img src={p.image_url} alt={p.name}/>:<div className="cart-placeholder">LM</div>}<div className="admin-product-info"><strong>{p.name}</strong><small>{p.category} · {money.format(Number(p.price))}{p.old_price? " · Prix normal "+money.format(Number(p.old_price)):""} · Stock : {p.stock} · {p.sku||"Sans SKU"}</small><small>{p.is_active?"Publié":"Masqué"} · {p.images?.length||0} image(s)</small></div><button className="text-button" onClick={()=>editProduct(p)}>Modifier</button><button className="text-button" onClick={()=>act(adminUpdateProduct,{productId:p.id,name:p.name,price:Number(p.price),category:p.category,description:p.description,imageUrl:p.image_url,isActive:!p.is_active,oldPrice:p.old_price,discountEndsAt:p.discount_ends_at,lowStockThreshold:p.low_stock_threshold})}>{p.is_active?"Masquer":"Publier"}</button><button className="text-button" onClick={()=>showStockHistory(p)}>Historique du stock</button><button className="text-button danger-action" onClick={()=>{if(window.confirm("Archiver ce produit ?"))act(adminArchiveProduct,{productId:p.id},"Produit archivé.");}}>Archiver</button></div>
      <div className="admin-product-gallery">
       {(p.images||[]).map(image=><div className="admin-gallery-item" key={image.id}>{image.url&&<img src={image.url} alt={image.alt_text||p.name}/>}<span>{image.is_primary?"Principale":"Secondaire"}</span>{!image.is_primary&&<button className="text-button" onClick={()=>act(adminSetPrimaryProductImage,{imageId:image.id},"Image principale mise à jour.")}>Définir principale</button>}<button className="text-button danger-action" onClick={()=>act(adminDeleteProductImage,{imageId:image.id},"Image supprimée.")}>Supprimer</button></div>)}
       <label>Ajouter une image<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy||(p.images?.length||0)>=8} onChange={e=>uploadGalleryImage(e,p.id)}/></label>
      </div>
     </article>)}
     {!data.products.length&&!data.sectionErrors?.includes("products")&&!data.clientSectionErrors?.includes("dashboard")&&<p className="muted-note">Aucun produit enregistré.</p>}
     {data.sectionErrors?.includes("products")&&<p className="muted-note">Le catalogue est temporairement indisponible. Les autres fonctions ADM restent accessibles ; actualisez pour réessayer.</p>}
     {editingProduct&&<div className="product-edit-overlay" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)setEditingProduct(null);}}>
      <section className="product-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-product-title" onKeyDown={event=>{if(event.key==="Escape"&&!busy)setEditingProduct(null);}}>
       <header className="product-edit-header">
        <div><span className="section-kicker">FICHE PRODUIT</span><h2 id="edit-product-title">Modifier le produit</h2><p>Les modifications seront appliquées à la fiche sélectionnée.</p></div>
        <button type="button" className="product-edit-close" aria-label="Fermer" disabled={busy} onClick={()=>setEditingProduct(null)}>×</button>
       </header>
       <div className="product-edit-summary">
        {editingProduct.imageUrl?<img src={editingProduct.imageUrl} alt="" />:<div className="cart-placeholder">LM</div>}
        <div><strong>{editingProduct.name||"Produit sans nom"}</strong><small>Stock : {editingProduct.currentStock} · Référence : {editingProduct.currentSku||"Non définie"}</small></div>
       </div>
       <form className="account-form product-edit-form" onSubmit={saveProductChanges}>
        <div className="form-two">
         <label>Nom du produit<input autoFocus required maxLength="180" value={editingProduct.name} onChange={event=>setEditingProduct(current=>({...current,name:event.target.value}))}/></label>
         <label>Catégorie<select required value={editingProduct.category} onChange={event=>setEditingProduct(current=>({...current,category:event.target.value}))}><option value="">Choisir une catégorie</option>{categories.filter(category=>category.is_active).map(category=><option key={category.slug} value={category.slug}>{category.name}</option>)}</select></label>
        </div>
        {!editingProduct.category&&<p className="product-edit-hint">La catégorie actuelle n'est plus active. Choisissez une catégorie disponible avant d'enregistrer.</p>}
        <div className="form-two">
         <label>Prix actuel (HTG)<input type="number" min="0" step="0.01" required value={editingProduct.price} onChange={event=>setEditingProduct(current=>({...current,price:event.target.value}))}/></label>
         <label>Prix normal (HTG, facultatif)<input type="number" min="0" step="0.01" value={editingProduct.oldPrice} onChange={event=>setEditingProduct(current=>({...current,oldPrice:event.target.value}))}/></label>
        </div>
        <div className="form-two">
         <label>Fin de promotion<input type="datetime-local" value={editingProduct.discountEndsAt} onChange={event=>setEditingProduct(current=>({...current,discountEndsAt:event.target.value}))}/></label>
         <label>Seuil d'alerte du stock<input type="number" min="0" step="1" value={editingProduct.lowStockThreshold} onChange={event=>setEditingProduct(current=>({...current,lowStockThreshold:event.target.value}))}/></label>
        </div>
        <label>Description<textarea maxLength="2000" rows="4" value={editingProduct.description} onChange={event=>setEditingProduct(current=>({...current,description:event.target.value}))}/></label>
        <label>Image principale (URL)<input type="text" maxLength="1000" placeholder="https://…" value={editingProduct.imageUrl} onChange={event=>setEditingProduct(current=>({...current,imageUrl:event.target.value}))}/></label>
        {editingProduct.imageUrl&&<img className="product-edit-preview" src={editingProduct.imageUrl} alt="Aperçu de la nouvelle image principale"/>}
        <label className="check-label"><input type="checkbox" checked={editingProduct.isActive} onChange={event=>setEditingProduct(current=>({...current,isActive:event.target.checked}))}/> Produit visible dans la boutique</label>
        <p className="product-edit-hint">Le stock disponible et la référence SKU restent inchangés. Pour ajuster le stock, utilisez l'onglet Inventaire.</p>
        <div className="product-edit-actions">
         <button type="button" className="text-button" disabled={busy} onClick={()=>setEditingProduct(null)}>Annuler</button>
         <button className="account-submit" disabled={busy||!categories.some(category=>category.slug===editingProduct.category&&category.is_active)}>{busy?"Enregistrement…":"Enregistrer les modifications"}</button>
        </div>
       </form>
      </section>
     </div>}
    </section>

    {historyProduct&&<section className="commerce-panel" data-admin-panel="products" hidden={activeTab!=="products"}><div className="staff-section-heading"><h2>Historique des mouvements de stock</h2><button className="text-button" onClick={()=>{setHistoryProduct("");setHistory([]);}}>Fermer</button></div>{history.map(item=><div className="table-line" key={item.id}><span>{new Date(item.created_at).toLocaleString("fr-FR")} · {item.movement_type}<small>{item.note||""} · {item.actor_name||"Système"}</small></span><strong>{Number(item.quantity_delta)>0?"+":""}{item.quantity_delta}</strong></div>)}{!history.length&&<p className="muted-note">Aucun mouvement enregistré.</p>}</section>}

    <section className="commerce-panel" data-admin-panel="promotions" hidden={activeTab!=="promotions"}>
     <h2>Codes promotionnels et coupons</h2>
     <form className="account-form" onSubmit={saveCoupon}>
      <div className="form-two"><label>Code<input required value={coupon.code} onChange={e=>setCoupon({...coupon,code:e.target.value.toUpperCase()})}/></label><label>Type de remise<select value={coupon.discountType} onChange={e=>setCoupon({...coupon,discountType:e.target.value})}><option value="percent">Pourcentage</option><option value="fixed">Montant fixe (HTG)</option></select></label></div>
      <div className="form-two"><label>Valeur de remise<input type="number" min="0.01" step="0.01" required value={coupon.discountValue} onChange={e=>setCoupon({...coupon,discountValue:e.target.value})}/></label><label>Commande minimum (HTG)<input type="number" min="0" value={coupon.minimumOrder} onChange={e=>setCoupon({...coupon,minimumOrder:e.target.value})}/></label></div>
      <div className="form-two"><label>Nombre max. d'utilisations<input type="number" min="1" value={coupon.maxUses} onChange={e=>setCoupon({...coupon,maxUses:e.target.value})} placeholder="Illimité"/></label><label>Début<input type="datetime-local" value={coupon.startsAt} onChange={e=>setCoupon({...coupon,startsAt:e.target.value})}/></label></div>
      <label>Fin<input type="datetime-local" value={coupon.endsAt} onChange={e=>setCoupon({...coupon,endsAt:e.target.value})}/></label>
      <label className="check-label"><input type="checkbox" checked={coupon.isActive} onChange={e=>setCoupon({...coupon,isActive:e.target.checked})}/> Actif</label>
      <div className="address-actions"><button className="account-submit" disabled={busy}>{editingCoupon?"Mettre à jour":"Créer le coupon"}</button>{editingCoupon&&<button type="button" className="text-button" onClick={()=>{setEditingCoupon("");setCoupon(emptyCoupon);}}>Annuler</button>}</div>
     </form>
     {coupons.map(c=><div className="table-line" key={c.id}><span><strong>{c.code}</strong><small> · {c.discount_type==="percent"?c.discount_value+" %":money.format(Number(c.discount_value))} · {c.redeemed} utilisation(s) · {c.is_active?"Actif":"Archivé"}</small></span><button className="text-button" onClick={()=>{setEditingCoupon(c.id);setCoupon({code:c.code,discountType:c.discount_type,discountValue:String(c.discount_value),minimumOrder:String(c.minimum_order),maxUses:c.max_uses==null?"":String(c.max_uses),startsAt:c.starts_at?new Date(c.starts_at).toISOString().slice(0,16):"",endsAt:c.ends_at?new Date(c.ends_at).toISOString().slice(0,16):"",isActive:c.is_active});}}>Modifier</button><button className="text-button" disabled={!c.is_active||busy} onClick={()=>act(adminArchiveCoupon,{couponId:c.id},"Coupon archivé.")}>Archiver</button></div>)}
    </section>

    <section className="commerce-panel" data-admin-panel="team" hidden={activeTab!=="team"}>
     <h2>Gestion des employés et responsabilités</h2>
     <p className="muted-note">Après nomination, chaque membre accède uniquement à l'espace lié à sa tâche. Vous pouvez enregistrer une nouvelle tâche, bloquer immédiatement ses sessions ou le retirer de l'équipe. Le compte Lama Market et l'historique commercial restent conservés. Chaque intervention est inscrite au journal d'administration.</p>
     <form className="account-form" onSubmit={createStaff}>
      <div className="form-two">
       <label>E-mail du compte<input type="email" required value={newStaff.email} onChange={e=>setNewStaff({...newStaff,email:e.target.value})}/></label>
       <label>Nom affiché<input required value={newStaff.displayName} onChange={e=>setNewStaff({...newStaff,displayName:e.target.value})}/></label>
      </div>
      <div className="form-two">
       <label>Téléphone<input value={newStaff.phone} onChange={e=>setNewStaff({...newStaff,phone:e.target.value})}/></label>
       <label>Responsabilité<select value={newStaff.staffRole} onChange={e=>setNewStaff({...newStaff,staffRole:e.target.value})}>
        <option value="manager">Responsable de magasin · accès général</option><option value="cashier">Caisse · commandes et paiements</option><option value="inventory">Inventaire · produits et stocks</option><option value="fulfillment">Préparation · traitement des commandes</option><option value="catalog_editor" disabled>Publication · création de produits (non activée dans la base de production)</option>
       </select></label>
      </div>
      <button className="account-submit" disabled={busy}>Ajouter à l'équipe</button>
     </form>
     {staff.map(person=><div className="table-line staff-member-line" key={person.user_id}>
      <span className="staff-member-identity"><strong>{person.display_name}</strong><small>{person.email} · {person.phone||"Sans téléphone"}</small><small className={person.is_active?"staff-member-active":"staff-member-blocked"}>{person.is_active?"Accès actif":"Accès bloqué"}</small></span>
      <div className="staff-member-actions">
       <select value={staffRoleDrafts[person.user_id]??person.staff_role} disabled={busy} aria-label={`Nouvelle tâche de ${person.display_name}`} onChange={e=>setStaffRoleDrafts(current=>({...current,[person.user_id]:e.target.value}))}>
        <option value="manager">Responsable de magasin · accès général</option><option value="cashier">Caisse · commandes et paiements</option><option value="inventory">Inventaire · produits et stocks</option><option value="fulfillment">Préparation · traitement des commandes</option><option value="catalog_editor" disabled>Publication · création de produits (non activée dans la base de production)</option>
       </select>
       <button className="text-button" disabled={busy||(staffRoleDrafts[person.user_id]??person.staff_role)===person.staff_role} onClick={()=>updateStaff(person,{staffRole:staffRoleDrafts[person.user_id]})}>Enregistrer la tâche</button>
       <button className="text-button" disabled={busy} onClick={()=>updateStaff(person,{isActive:!person.is_active})}>{person.is_active?"Bloquer l'accès":"Réactiver l'accès"}</button>
       <button className="text-button staff-remove-button" disabled={busy} onClick={()=>removeStaff(person)}>Retirer de l'équipe</button>
      </div>
     </div>)}
     {!staff.length&&<p className="muted-note">Aucun employé autorisé pour le moment.</p>}
    </section>

    <section className="commerce-panel" data-admin-panel="customers" hidden={activeTab!=="customers"}>
     <h2>Clients</h2>
     <div className="table-line"><strong>{customers.length} compte(s) client</strong></div>
     {customers.map(person=><div className="table-line" key={person.id}><span><strong>{person.preferred_name||person.name||person.email}</strong><small>{person.email} · {person.phone||"Téléphone non renseigné"} · {person.order_count} commande(s) · Dernier achat : {person.last_order_at?new Date(person.last_order_at).toLocaleDateString("fr-FR"):"Aucun"}</small></span><strong>{money.format(Number(person.total_paid))}</strong></div>)}
    </section>

    <section className="commerce-panel" data-admin-panel="inventory" hidden={activeTab!=="inventory"}>
     <h2>Alertes et mouvements d'inventaire</h2>
     <button className="text-button" disabled={busy} onClick={releaseExpired}>Libérer les réservations expirées</button>
     {data.lowStock.map(p=><div className="table-line" key={p.id}><span>{p.name}</span><strong>{p.stock} / seuil {p.low_stock_threshold}</strong><button className="text-button" onClick={()=>{const value=window.prompt("Variation de stock (8 pour ajouter, -2 pour retirer)");if(value!==null&&value.trim())act(adminAdjustStock,{productId:p.id,delta:Number(value),note:"Ajustement depuis le tableau de bord"});}}>Ajuster le stock</button></div>)}
     {!data.lowStock.length&&!data.sectionErrors?.includes("lowStock")&&<p className="muted-note">Aucune alerte de stock.</p>}
     {data.sectionErrors?.includes("lowStock")&&<p className="muted-note">La liste des alertes de stock n’a pas pu être chargée. Réessayez l’actualisation.</p>}
    </section>

    <section className="commerce-panel" data-admin-panel="payments" hidden={activeTab!=="payments"}>
     <div className="staff-section-heading"><div><span className="section-kicker">ENCAISSEMENTS</span><h2>Historique des paiements et remboursements</h2></div><span className="staff-count">{data.clientSectionErrors?.includes("payments")?"—":payments.length}</span></div>
     <p className="muted-note">Le remboursement est enregistré après son exécution effective hors boutique. La référence de transaction et le justificatif sont obligatoires pour le clôturer.</p>
     <button type="button" className="text-button" disabled={busy} onClick={reconcilePayments}>Vérifier les paiements mobiles en attente</button>
     {reconcileResult&&<div className="form-message" role="status">{reconcileResult.results?.map((r,i)=><div key={i}>{r.orderNumber} · {r.status}{r.message?" · "+r.message:""}</div>)}</div>}
     {payments.map(payment=><PaymentAdminRow key={payment.id} payment={payment} busy={busy} onRequest={requestRefund} onUpdate={updateRefund} onUpload={uploadRefundProof} onViewProof={viewRefundProof}/>)}
     {data.clientSectionErrors?.includes("payments")&&<p className="muted-note">L’historique des paiements est temporairement indisponible. Réessayez avant de conclure qu’aucun paiement n’existe.</p>}
     {!data.clientSectionErrors?.includes("payments")&&!payments.length&&<p className="muted-note">Aucun paiement enregistré.</p>}
    </section>
    <section className="commerce-panel" data-admin-panel="notifications" hidden={activeTab!=="notifications"}>
     <div className="staff-section-heading"><div><span className="section-kicker">CENTRE DE NOTIFICATIONS</span><h2>Alertes administratives</h2></div><span className="staff-count">{adminNotifications.length}</span></div>
     {adminNotifications.map(item=><div className="notification-row" key={item.id}><strong>{item.title}</strong><p>{item.message}</p><small>{new Date(item.created_at).toLocaleString("fr-FR")} · E-mail : {item.email_status||"non envoyé"}{item.email_error?" · "+item.email_error:""}</small></div>)}
     {data.clientSectionErrors?.includes("notifications")&&<p className="muted-note">Les alertes n’ont pas pu être chargées. Réessayez l’actualisation.</p>}
     {!data.clientSectionErrors?.includes("notifications")&&!adminNotifications.length&&<p className="muted-note">Aucune alerte administrative enregistrée.</p>}
    </section>
    <section className="commerce-panel" data-admin-panel="orders" hidden={activeTab!=="orders"}>
     <div className="admin-order-board-heading">
      <div><h2>Commandes récentes</h2><p>La préparation détaillée et le suivi par étape sont disponibles dans l’espace de travail attribué à l’équipe.</p></div>
      <Link to="/equipe" className="text-button">Ouvrir l’espace de préparation</Link>
     </div>
     {data.orders.map(o=><div className="admin-order-line" key={o.id}><div><strong>{o.order_number}</strong><small>{o.status} · {o.payment_status} · {o.delivery_status}</small></div><strong>{money.format(Number(o.total))}</strong>
      <select value={o.status} disabled={busy||["completed","cancelled"].includes(o.status)} onChange={e=>act(adminUpdateOrderStatus,{orderId:o.id,status:e.target.value})}><option value="confirmed">Confirmée</option><option value="preparing">En préparation</option><option value="ready_for_delivery">Prête à livrer</option><option value="completed">Terminée</option><option value="cancelled">Annulée</option></select>
     </div>)}
     {data.sectionErrors?.includes("orders")&&<p className="muted-note">Les commandes ne peuvent pas être chargées pour le moment. N’interprétez pas cette liste comme vide ; réessayez.</p>}
     {!data.sectionErrors?.includes("orders")&&!data.orders.length&&<p className="muted-note">Aucune commande enregistrée pour le moment.</p>}
    </section>

    <section className="commerce-panel" data-admin-panel="delivery" hidden={activeTab!=="delivery"}><h2>Affecter les livraisons</h2>
     {deliveries.filter(d=>d.order_status!=="cancelled"&&["unassigned","failed"].includes(d.status)).map(d=><div className="admin-order-line delivery-admin-line" key={d.id}>
      <div><strong>{d.order_number} · {d.address_snapshot?.recipientName}</strong><small>{d.address_snapshot?.phone} · {d.address_snapshot?.addressLine}</small><small>{d.address_snapshot?.area} · {d.address_snapshot?.city} · {d.failure_reason||""}</small></div>
      <select defaultValue="" disabled={data.sectionErrors?.includes("couriers")} onChange={e=>{if(e.target.value)act(adminAssignCourier,{deliveryId:d.id,courierId:e.target.value});}}><option value="" disabled>Choisir un livreur</option>{data.couriers.filter(c=>c.is_active).map(c=><option key={c.user_id} value={c.user_id}>{c.display_name}</option>)}</select>
     </div>)}
     {data.clientSectionErrors?.includes("deliveries")&&<p className="muted-note">La liste des livraisons n’a pas pu être chargée. Aucune mission n’a été modifiée ; réessayez avant de conclure qu’il n’y a rien à affecter.</p>}
     {data.sectionErrors?.includes("couriers")&&<p className="muted-note">La liste des livreurs est indisponible. Les affectations sont désactivées jusqu’à son rétablissement.</p>}
     {!data.clientSectionErrors?.includes("deliveries")&&!deliveries.some(d=>d.order_status!=="cancelled"&&["unassigned","failed"].includes(d.status))&&<p className="muted-note">Aucune livraison à affecter.</p>}
    </section>

    <section className="commerce-panel" data-admin-panel="delivery" hidden={activeTab!=="delivery"}><h2>Suivi des livraisons</h2>
     {deliveries.map(d=><div className="table-line" key={d.id}><span><strong>{d.order_number}</strong><small>{d.address_snapshot?.recipientName} · {d.address_snapshot?.phone} · {d.address_snapshot?.addressLine}, {d.address_snapshot?.city} · {d.status}</small></span><span>{d.courier_name||"Non attribuée"}</span>{d.proof_url&&<span>Preuve ajoutée</span>}</div>)}
     {data.clientSectionErrors?.includes("deliveries")&&<p className="muted-note">Le suivi des livraisons est temporairement indisponible. Réessayez ; les missions existantes n’ont pas été supprimées.</p>}
    </section>

    <section className="commerce-panel" data-admin-panel="field" hidden={activeTab!=="field"}>
     <div className="staff-section-heading">
      <div><span className="section-kicker">LOCALISATION GPS PRIVÉE</span><h2>Mes livreurs sur le terrain</h2></div>
      <span className="staff-count">{fieldCouriers.length}</span>
     </div>
     <p className="muted-note">Seuls les livreurs ayant démarré une livraison apparaissent ici. La carte est réservée à l'administration ; aucune position GPS n'est affichée au client.</p>
     {fieldError&&<div className="form-message" role="status">{fieldError}</div>}
     {fieldLoading&&<p className="muted-note">Chargement des livreurs sur le terrain…</p>}
     {!fieldCouriers.length&&!fieldLoading&&!fieldError&&<p className="muted-note">Aucun livreur en cours de livraison. Un livreur apparaîtra ici après avoir démarré une livraison et autorisé le GPS.</p>}
     {fieldCouriers.length>0&&<div className="field-courier-layout">
      <div className="field-courier-list" aria-label="Livreurs en cours de livraison">
       {fieldCouriers.map(person=><button type="button" key={person.courier_id} className={selectedFieldCourier===person.courier_id?"field-courier-choice active":"field-courier-choice"} aria-pressed={selectedFieldCourier===person.courier_id} onClick={()=>setSelectedFieldCourier(person.courier_id)}>
        <strong>{person.courier_name}</strong>
        <small>{person.courier_phone||"Téléphone non renseigné"}</small>
        <small>{person.active_deliveries} livraison(s) · {(person.order_numbers||[]).join(", ")}</small>
        <span>{!person.recorded_at?"GPS en attente":Date.now()-new Date(person.recorded_at).getTime()>60000?"Dernière position ancienne":"Position actualisée"}</span>
       </button>)}
      </div>
      <div className="field-courier-detail">
       {selectedFieldCourierData&&<>
        <div className="staff-section-heading"><div><h3>{selectedFieldCourierData.courier_name}</h3><p className="muted-note">Commandes actives : {(selectedFieldCourierData.order_numbers||[]).join(", ")}</p></div></div>
        {selectedFieldCourierData.latitude!=null&&selectedFieldCourierData.longitude!=null
         ? <>
          <iframe className="field-courier-map" title={"Position GPS de "+selectedFieldCourierData.courier_name} src={courierMapEmbedUrl(selectedFieldCourierData)} loading="lazy" referrerPolicy="no-referrer-when-downgrade"/>
          <p className="muted-note">Dernière position reçue : {new Date(selectedFieldCourierData.recorded_at).toLocaleString("fr-FR")}{selectedFieldCourierData.accuracy_m!=null?" · Précision GPS ±"+Math.round(Number(selectedFieldCourierData.accuracy_m))+" m":""}</p>
          <a className="text-button" href={"https://www.openstreetmap.org/?mlat="+selectedFieldCourierData.latitude+"&mlon="+selectedFieldCourierData.longitude+"#map=16/"+selectedFieldCourierData.latitude+"/"+selectedFieldCourierData.longitude} target="_blank" rel="noreferrer">Ouvrir dans OpenStreetMap</a>
         </>
         : <p className="muted-note">{selectedFieldCourierData.recorded_at
          ?"Dernière position reçue le "+new Date(selectedFieldCourierData.recorded_at).toLocaleString("fr-FR")+". Aucune actualisation GPS depuis plus d'une minute ; cette ancienne position n'est pas affichée."
          :"Le livreur est en cours de livraison, mais aucune position GPS n'a encore été reçue."}</p>}
       </>}
      </div>
     </div>}
     <div className="staff-section-heading"><div><span className="section-kicker">ARCHIVES DE SUIVI</span><h3>Rapports GPS journaliers</h3></div><span className="staff-count">{dailyRouteReports.length}</span></div>
     <p className="muted-note">Chaque jour possède son PDF récapitulatif. Chaque livraison clôturée possède également son propre PDF de parcours, conservé séparément. Les fichiers sont privés et accessibles uniquement à l'administration.</p>
     {dailyRouteReportError&&<div className="form-message" role="status">{dailyRouteReportError}</div>}
     {dailyRouteReports.map(report=><article className="daily-route-report" key={report.report_date}>
      <div className="staff-section-heading"><div><strong>{new Date(report.report_date+"T12:00:00").toLocaleDateString("fr-HT",{timeZone:"America/Port-au-Prince",dateStyle:"full"})}</strong><small>{report.delivery_count} livraison(s) suivie(s) · {report.point_count} points GPS · {report.route_pdf_count} PDF individuel(s)</small></div>
       <button type="button" className="text-button" onClick={()=>downloadDailyRouteReport(report.report_date)}>Télécharger le rapport journalier (PDF)</button>
      </div>
      <small>SHA-256 du rapport : {report.sha256}</small>
      <small>{report.email_status==="sent"?"Rapport envoyé par e-mail à "+report.email_recipient_count+" administrateur(s)":report.email_status==="partial"?"Envoi e-mail partiel":report.email_status==="failed"?"Échec de l'envoi e-mail":"PDF archivé ; envoi e-mail non configuré"}</small>
      <div className="delivery-route-pdf-list">
       {(report.route_pdfs||[]).map(route=><div className="table-line" key={route.id}>
        <span><strong>{route.order_number} · {route.courier_name}</strong><small>{route.point_count} points GPS · SHA-256 : {route.sha256}</small></span>
        <button type="button" className="text-button" onClick={()=>downloadDeliveryRoutePdf(route.id)}>PDF individuel du parcours</button>
       </div>)}
       {!(report.route_pdfs||[]).length&&<p className="muted-note">Aucun trajet clôturé avec GPS ce jour-là. Les parcours des livraisons ouvertes seront archivés à leur clôture.</p>}
      </div>
     </article>)}
     {!dailyRouteReports.length&&!dailyRouteReportError&&<p className="muted-note">Aucun rapport journalier n'a encore été créé. Le premier sera généré automatiquement après l'activation de l'historique GPS.</p>}
    </section>

    <section className="commerce-panel" data-admin-panel="reports" hidden={activeTab!=="reports"}>
     <div className="staff-section-heading"><div><span className="section-kicker">ANALYSE COMMERCIALE</span><h2>Rapports et suivi commercial · 90 jours</h2></div></div>
     <div className="admin-stat-grid">
      <Stat label="Commandes réglées" value={!reports||reports.sectionErrors?.includes("summary")?"—":reports.summary?.paid_orders??0}/>
      <Stat label="Commandes totales" value={!reports||reports.sectionErrors?.includes("summary")?"—":reports.summary?.total_orders??0}/>
      <Stat label="Montant encaissé" value={!reports||reports.sectionErrors?.includes("summary")?"—":money.format(Number(reports.summary?.net_collected||0))}/>
      <Stat label="Montant brut reconnu" value={!reports||reports.sectionErrors?.includes("summary")?"—":money.format(Number(reports.summary?.gross_revenue||0))}/>
      <Stat label="Panier moyen encaissé" value={!reports||reports.sectionErrors?.includes("summary")?"—":money.format(Number(reports.summary?.average_order||0))}/>
      <Stat label="Paiements en attente" value={!reports||reports.sectionErrors?.includes("summary")?"—":reports.summary?.pending_payments??0}/>
      <Stat label="Paiements échoués" value={!reports||reports.sectionErrors?.includes("summary")?"—":reports.summary?.failed_payments??0}/>
     </div>
     {data.clientSectionErrors?.includes("reports")&&<p className="muted-note">Le service de rapports n’a pas pu répondre. Les dernières données déjà chargées restent visibles ; ne considérez pas les indicateurs absents comme des zéros.</p>}
     <div className="report-export-actions">
      <button className="text-button" disabled={!reports||reports.sectionErrors?.includes("daily")} onClick={()=>exportCsv("lama-market-ventes-90-jours.csv",reports?.daily||[],[{label:"Date",get:r=>r.sales_day},{label:"Commandes",get:r=>r.orders},{label:"Ventes HTG",get:r=>r.sales}])}>Exporter ventes CSV</button>
      <button className="text-button" disabled={!reports||data.clientSectionErrors?.includes("reports")||reports.sectionErrors?.includes("topProducts")} onClick={()=>exportCsv("lama-market-produits-vendus.csv",reports?.topProducts||[],[{label:"Produit",get:r=>r.product_name},{label:"Quantité",get:r=>r.quantity},{label:"Ventes HTG",get:r=>r.sales}])}>Exporter produits CSV</button>
      <button className="text-button" disabled={!reports||data.clientSectionErrors?.includes("reports")||reports.sectionErrors?.includes("stock")} onClick={()=>exportCsv("lama-market-stocks.csv",reports?.stock||[],[{label:"Produit",get:r=>r.name},{label:"SKU",get:r=>r.sku},{label:"Catégorie",get:r=>r.category},{label:"Stock",get:r=>r.stock},{label:"Seuil",get:r=>r.low_stock_threshold},{label:"Actif",get:r=>r.is_active}])}>Exporter stocks CSV</button>
      <button className="text-button" disabled={data.clientSectionErrors?.includes("payments")||data.clientSectionErrors?.includes("reports")||reports?.sectionErrors?.includes("paymentMethods")} onClick={()=>exportCsv("lama-market-paiements.csv",payments,[{label:"Commande",get:r=>r.order_number},{label:"Client",get:r=>r.customer_name},{label:"Méthode",get:r=>r.method},{label:"Fournisseur",get:r=>r.provider},{label:"Montant HTG",get:r=>r.amount},{label:"Statut",get:r=>r.status},{label:"Référence",get:r=>r.external_reference},{label:"Date",get:r=>r.created_at}])}>Exporter paiements CSV</button>
     </div>
     {reports?.sectionErrors?.length>0&&<p className="muted-note">Certaines données de rapport sont temporairement indisponibles ({reports.sectionErrors.map(key=>reportLabels[key]||key).join(", ")}). Les autres rapports restent consultables ; réessayez l’actualisation.</p>}
     <h3>Historique des ventes</h3>
     <div className="report-table-wrap"><table className="report-table"><thead><tr><th>Date</th><th>Commandes encaissées</th><th>Ventes HTG</th></tr></thead><tbody>{(reports?.daily||[]).map(d=><tr key={d.sales_day}><td>{new Date(d.sales_day).toLocaleDateString("fr-FR")}</td><td>{d.orders}</td><td>{money.format(Number(d.sales))}</td></tr>)}</tbody></table></div>
     {reports?.sectionErrors?.includes("daily")&&<p className="muted-note">L’historique journalier n’a pas été actualisé. Les données ne doivent pas être considérées comme nulles.</p>}
     <h3>Produits les plus vendus</h3>
     {(reports?.topProducts||[]).map((p,i)=><div className="table-line" key={p.product_name}><span>{i+1}. {p.product_name}</span><span>{p.quantity} vendu(s)</span><strong>{money.format(Number(p.sales))}</strong></div>)}
     <h3>État des stocks</h3>
     {(reports?.stock||[]).slice(0,20).map(p=><div className="table-line" key={p.id}><span><strong>{p.name}</strong><small>{p.sku||"Sans référence"} · {p.category}</small></span><span>{p.stock} en stock</span><strong>Seuil {p.low_stock_threshold}</strong></div>)}
     <h3>Encaissements par moyen de paiement</h3>
     {(reports?.paymentMethods||[]).map(p=><div className="table-line" key={p.method}><span>{p.method}</span><span>{p.transactions} transaction(s)</span><strong>{money.format(Number(p.collected))}</strong></div>)}
    </section>
   </>}
  </div>
 </main>;
}
function Stat({label,value}){return <div className="admin-stat"><small>{label}</small><strong>{value}</strong></div>}

function PaymentAdminRow({payment,busy,onRequest,onUpdate,onUpload,onViewProof}){
 const [amount,setAmount]=useState("");
 const [reason,setReason]=useState("");
 const [draftError,setDraftError]=useState("");
 const money=new Intl.NumberFormat("fr-HT",{style:"currency",currency:"HTG"});
 const refunds=payment.refunds||[];
 const canRefund=["paid","cash_collected","partially_refunded"].includes(payment.status);
 async function request(event){
  event.preventDefault();setDraftError("");
  const ok=await onRequest(payment.id,amount,reason);
  if(ok){setAmount("");setReason("");}
 }
 return <article className="payment-admin-card">
  <div className="payment-admin-heading"><div><strong>{payment.order_number}</strong><small>{payment.customer_name||payment.email} · {payment.method} · {payment.provider||"Paiement direct"}</small></div><div><strong>{money.format(Number(payment.amount))}</strong><span className={"payment-status status-"+payment.status}>{payment.status}</span></div></div>
  {payment.external_reference&&<p className="muted-note">Référence : {payment.external_reference}</p>}
  <p className="muted-note">Montant déjà remboursé : {money.format(Number(payment.refunded_total||0))} · Commande : {payment.order_status}</p>
  {refunds.map(refund=><RefundAdminRow key={refund.id} refund={refund} busy={busy} onUpdate={onUpdate} onUpload={onUpload} onViewProof={onViewProof}/>)}
  {canRefund&&<form className="account-form refund-request-form" onSubmit={request}>
   <strong>Enregistrer une demande de remboursement</strong>
   <div className="form-two"><label>Montant HTG<input type="number" min="0.01" max={Math.max(0,Number(payment.amount)-Number(payment.refunded_total||0))} step="0.01" required value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Motif<input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label></div>
   {draftError&&<small role="alert">{draftError}</small>}
   <button className="account-submit" disabled={busy}>Créer la demande</button>
  </form>}
 </article>;
}
function RefundAdminRow({refund,busy,onUpdate,onUpload,onViewProof}){
 const [status,setStatus]=useState(refund.status);
 const [reference,setReference]=useState(refund.externalReference||"");
 const [file,setFile]=useState(null);
 const [error,setError]=useState("");
 const [uploading,setUploading]=useState(false);
 const money=new Intl.NumberFormat("fr-HT",{style:"currency",currency:"HTG"});
 async function save(){
  setError("");setUploading(true);
  try{
   let proof=refund.proofStorageKey||"";
   if(file){proof=await onUpload(refund.id,file);}
   await onUpdate(refund.id,status,reference,proof);
  }catch(e){setError(e.message||"Mise à jour impossible.");}
  finally{setUploading(false);}
 }
 return <div className="refund-admin-row">
  <div className="payment-admin-heading"><strong>{money.format(Number(refund.amount))}</strong><span className={"payment-status status-"+status}>{status}</span></div>
  <p>{refund.reason}</p>
  <div className="form-two">
   <label>Statut<select value={status} disabled={refund.status==="completed"||busy} onChange={e=>setStatus(e.target.value)}><option value="requested">Demandé</option><option value="processing">En traitement</option><option value="completed">Effectué</option><option value="failed">Échoué</option><option value="cancelled">Annulé</option></select></label>
   <label>Référence du remboursement<input value={reference} disabled={refund.status==="completed"||busy} onChange={e=>setReference(e.target.value)} placeholder="Référence du transfert"/></label>
  </div>
  <label>Justificatif du remboursement (PDF, JPG, PNG, WebP · 8 Mo maximum)<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={refund.status==="completed"||busy} onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
  {refund.proofStorageKey&&<button type="button" className="text-button" onClick={()=>onViewProof(refund.id)}>Ouvrir le justificatif sécurisé</button>}
  {error&&<div className="form-message" role="alert">{error}</div>}
  <button type="button" className="account-submit" disabled={busy||uploading||refund.status==="completed"} onClick={save}>{uploading?"Envoi…":"Enregistrer le remboursement"}</button>
 </div>;
}

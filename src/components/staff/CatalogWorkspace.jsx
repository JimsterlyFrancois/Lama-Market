import { useEffect, useState } from "react";
import {
  adminImportProductImage, deleteCatalogProductDraft,
  getCatalogPublicationWorkspace, publishCatalogProductDraft, saveCatalogProductDraft,
  searchProductImages, updateCatalogPublishedProduct,
} from "../../lib/commerce";
import { getAccessToken } from "../../lib/auth-client";
import "./CatalogWorkspace.css";

const emptyDraft = {
  name:"",category:"",description:"",price:"",oldPrice:"",sku:"",
  imageUrl:"",imageKey:"",imageAttribution:"",imageSourceUrl:"",
  imageCreator:"",imageLicense:"",imageLicenseUrl:"",
};
const money = new Intl.NumberFormat("fr-HT",{style:"currency",currency:"HTG",maximumFractionDigits:2});
const tabs = [{id:"create",label:"Nouvelle fiche"},{id:"drafts",label:"Brouillons"},{id:"published",label:"Catalogue publié"}];

export default function CatalogWorkspace() {
  const [activeTab,setActiveTab]=useState("create");
  const [draft,setDraft]=useState(emptyDraft),[draftId,setDraftId]=useState("");
  const [categories,setCategories]=useState([]),[savedDrafts,setSavedDrafts]=useState([]),[products,setProducts]=useState([]);
  const [publishedSearch,setPublishedSearch]=useState(""),[publishedFilter,setPublishedFilter]=useState("all");
  const [productsPage,setProductsPage]=useState(1),[productsTotal,setProductsTotal]=useState(0),[productsPageSize,setProductsPageSize]=useState(30);
  const [editingProduct,setEditingProduct]=useState(null),[editForm,setEditForm]=useState(null),[editImage,setEditImage]=useState(null);
  const [results,setResults]=useState([]),[resultPage,setResultPage]=useState(1),[resultTotal,setResultTotal]=useState(0),[imageTarget,setImageTarget]=useState("draft");
  const [busy,setBusy]=useState(false),[searchBusy,setSearchBusy]=useState(false),[loading,setLoading]=useState(true),[notice,setNotice]=useState(""),[error,setError]=useState("");

  async function loadWorkspace(options={}) {
    const page=options.page??productsPage;
    const query=options.query??publishedSearch;
    const filter=options.filter??publishedFilter;
    try {
      const token=await getAccessToken();
      const data=await getCatalogPublicationWorkspace({data:{token,page,query,status:filter}});
      setCategories(data.categories||[]);setSavedDrafts(data.drafts||[]);setProducts(data.products||[]);
      setProductsPage(data.productsPage||page);setProductsTotal(Number(data.productsTotal)||0);
      setProductsPageSize(data.productsPageSize||30);setError("");
      return true;
    } catch(cause) {
      setError(cause.message||"Impossible de charger l'espace catalogue.");
      return false;
    } finally { setLoading(false); }
  }
  useEffect(()=>{
    let active=true;
    (async()=>{
      try {
        const token=await getAccessToken();
        const data=await getCatalogPublicationWorkspace({data:{token,page:1,query:"",status:"all"}});
        if(!active)return;
        setCategories(data.categories||[]);setSavedDrafts(data.drafts||[]);setProducts(data.products||[]);
        setProductsPage(data.productsPage||1);setProductsTotal(Number(data.productsTotal)||0);
        setProductsPageSize(data.productsPageSize||30);setError("");
      } catch(cause) {
        if(active)setError(cause.message||"Impossible de charger l'espace catalogue.");
      } finally { if(active)setLoading(false); }
    })();
    return ()=>{active=false;};
  },[]);

  const visibleProducts=products;

  function updateDraft(field,value){setDraft(current=>({...current,[field]:value}));}
  function updateEdit(field,value){setEditForm(current=>({...current,[field]:value}));}

  async function searchImages(target,page=1) {
    const query=(target==="draft"?draft.name:editForm?.name||"").trim();
    if(query.length<2){setNotice("Saisissez d'abord un nom de produit d'au moins deux caractères.");return;}
    setImageTarget(target);setSearchBusy(true);setNotice("");setError("");
    try {
      const token=await getAccessToken();
      const response=await searchProductImages({data:{token,query,page}});
      setResults(response.results||[]);setResultPage(response.page||page);setResultTotal(response.total||0);
      if(!response.results?.length)setNotice("Aucune image utilisable n'a été trouvée pour cette recherche.");
    } catch(cause){setError(cause.message||"La recherche d'images est indisponible.");}
    finally{setSearchBusy(false);}
  }

  async function importImage(image) {
    setBusy(true);setNotice("");setError("");
    try {
      if(imageTarget==="edit"){
        setEditImage({
          imageId:image.id,
          imageUrl:image.thumbnail,
          imageSourceUrl:image.sourceUrl||"",
          imageCreator:image.creator||"",
          imageLicense:image.license||"",
          imageLicenseUrl:image.licenseUrl||"",
        });
        setNotice("Photo sélectionnée. Elle sera importée et enregistrée avec sa provenance lors de la sauvegarde.");
        setResults([]);setResultTotal(0);
        return;
      }
      const token=await getAccessToken();
      const imported=await adminImportProductImage({data:{token,imageId:image.id}});
      const imageData={imageUrl:imported.publicUrl,imageKey:imported.key,imageAttribution:imported.attribution||"",imageSourceUrl:imported.sourceUrl||"",imageCreator:imported.creatorName||imported.creator||"",imageLicense:imported.license||"",imageLicenseUrl:imported.licenseUrl||""};
      setDraft(current=>({...current,...imageData}));
      setNotice("Photo autorisée importée dans le brouillon.");
      setResults([]);setResultTotal(0);
    } catch(cause){setError(cause.message||"Impossible d'importer cette image.");}
    finally{setBusy(false);}
  }

  async function saveDraft(event) {
    event?.preventDefault();setBusy(true);setNotice("");setError("");
    try {
      const token=await getAccessToken();
      const saved=await saveCatalogProductDraft({data:{token,draftId:draftId||null,payload:{...draft,stock:"0",lowStockThreshold:"5"}}});
      setDraftId(saved.id);await loadWorkspace();setNotice("Brouillon enregistré. Il reste modifiable dans l'onglet Brouillons.");
    } catch(cause){setError(cause.message||"Impossible d'enregistrer le brouillon.");}
    finally{setBusy(false);}
  }

  async function publishDraft() {
    if(!draft.name.trim()||!draft.category||draft.price===""||!draft.imageKey){setError("Complétez le nom, la catégorie, le prix et importez une photo autorisée.");return;}
    setBusy(true);setNotice("");setError("");
    try {
      const token=await getAccessToken();
      const saved=await saveCatalogProductDraft({data:{token,draftId:draftId||null,payload:{...draft,stock:"0",lowStockThreshold:"5"}}});
      await publishCatalogProductDraft({data:{token,draftId:saved.id}});
      setDraft(emptyDraft);setDraftId("");setResults([]);setResultPage(1);
      setPublishedSearch("");setPublishedFilter("all");setProductsPage(1);
      await loadWorkspace({page:1,query:"",filter:"all"});setActiveTab("published");
      setNotice("Fiche publiée. Le stock initial est à zéro ; l'équipe d'inventaire pourra le renseigner.");
    } catch(cause){setError(cause.message||"La publication a échoué. Le brouillon est conservé.");}
    finally{setBusy(false);}
  }

  function openDraft(item) {
    setDraft({...emptyDraft,...(item.payload||{})});setDraftId(item.id);setResults([]);setResultTotal(0);setActiveTab("create");
    setNotice("Brouillon chargé. Vous pouvez le modifier puis l'enregistrer ou le publier.");setError("");
  }

  async function removeDraft(id) {
    if(!window.confirm("Supprimer définitivement ce brouillon ?"))return;
    setBusy(true);setNotice("");
    try {
      const token=await getAccessToken();await deleteCatalogProductDraft({data:{token,draftId:id}});
      if(draftId===id){setDraft(emptyDraft);setDraftId("");}
      await loadWorkspace();setNotice("Brouillon supprimé.");
    } catch(cause){setError(cause.message||"Impossible de supprimer ce brouillon.");}
    finally{setBusy(false);}
  }

  function beginEdit(product) {
    setEditingProduct(product);
    setEditForm({name:product.name||"",category:product.category||"",description:product.description||"",price:String(product.price??""),oldPrice:product.old_price==null?"":String(product.old_price),isActive:product.is_active===true});
    setEditImage(null);setResults([]);setError("");setNotice("");
  }

  async function savePublishedProduct(event) {
    event.preventDefault();if(!editingProduct||!editForm)return;
    setBusy(true);setError("");setNotice("");
    try {
      const token=await getAccessToken();
      await updateCatalogPublishedProduct({data:{
        token,productId:editingProduct.id,...editForm,imageId:editImage?.imageId||null,
      }});
      setEditingProduct(null);setEditForm(null);setEditImage(null);setResults([]);
      await loadWorkspace();setNotice("Fiche mise à jour. Les quantités de stock restent gérées par l'inventaire.");
    } catch(cause){setError(cause.message||"La modification n'a pas pu être terminée.");}
    finally{setBusy(false);}
  }

  return (
    <section id="staff-catalog" className="commerce-panel staff-section catalog-workspace">
      <div className="staff-section-heading catalog-heading">
        <div><span className="section-kicker">ATELIER CATALOGUE</span><h2>Gestion des fiches produits</h2><p>Préparez les fiches, conservez les brouillons et maintenez les informations commerciales du catalogue.</p></div>
        <button type="button" className="text-button" disabled={busy} onClick={()=>void loadWorkspace()}>Actualiser</button>
      </div>
      <div className="catalog-tabs" role="tablist" aria-label="Outils du catalogue">
        {tabs.map(tab=><button key={tab.id} type="button" role="tab" aria-selected={activeTab===tab.id} className={activeTab===tab.id?"is-active":""} onClick={()=>setActiveTab(tab.id)}>{tab.label}{tab.id==="drafts"&&<span>{savedDrafts.length}</span>}{tab.id==="published"&&<span>{products.length}</span>}</button>)}
      </div>
      {error&&<p className="catalog-error" role="alert">{error}</p>}
      {notice&&<p className="catalog-notice" role="status">{notice}</p>}
      {loading&&<p className="catalog-empty">Chargement de l'atelier catalogue…</p>}

      {!loading&&activeTab==="create"&&<div className="catalog-panel-body">
        {draftId&&<div className="catalog-editing-label">Brouillon en cours de modification</div>}
        <div className="catalog-image-tools"><div><strong>Photothèque autorisée</strong><small>Les résultats affichent leur auteur et leur licence. Les images sont importées dans le stockage du marché.</small></div><button type="button" className="text-button" disabled={busy||searchBusy||draft.name.trim().length<2} onClick={()=>searchImages("draft",1)}>{searchBusy&&imageTarget==="draft"?"Recherche…":"Rechercher une photo"}</button></div>
        {imageTarget==="draft"&&results.length>0&&<ImageResults results={results} busy={busy} onChoose={importImage} page={resultPage} total={resultTotal} searchBusy={searchBusy} onPage={page=>searchImages("draft",page)}/>}
        {draft.imageUrl&&<ImagePreview imageUrl={draft.imageUrl} creator={draft.imageCreator} license={draft.imageLicense} sourceUrl={draft.imageSourceUrl} licenseUrl={draft.imageLicenseUrl}/>}
        <form className="account-form catalog-form" onSubmit={saveDraft}>
          <div className="form-two"><label>Nom du produit<input required maxLength={180} value={draft.name} onChange={event=>updateDraft("name",event.target.value)}/></label><label>Catégorie<select required value={draft.category} onChange={event=>updateDraft("category",event.target.value)}><option value="">Choisir une catégorie</option>{categories.map(category=><option key={category.slug} value={category.slug}>{category.name}</option>)}</select></label></div>
          <div className="form-two"><label>Prix de vente (HTG)<input type="number" min="0" step="0.01" required value={draft.price} onChange={event=>updateDraft("price",event.target.value)}/></label><label>Prix normal (facultatif)<input type="number" min="0" step="0.01" value={draft.oldPrice} onChange={event=>updateDraft("oldPrice",event.target.value)}/></label></div>
          <label>Référence / SKU<input maxLength={80} value={draft.sku} onChange={event=>updateDraft("sku",event.target.value)}/></label>
          <label>Description<textarea maxLength={2000} rows={4} value={draft.description} onChange={event=>updateDraft("description",event.target.value)}/></label>
          <div className="catalog-separation-note">La fiche est publiée avec un stock initial à zéro. L'équipe d'inventaire gère les quantités et les seuils d'alerte.</div>
          <div className="catalog-form-actions"><button type="submit" className="text-button" disabled={busy}>{busy?"Enregistrement…":"Enregistrer le brouillon"}</button><button type="button" className="account-submit" disabled={busy} onClick={publishDraft}>{busy?"Traitement…":"Publier la fiche"}</button></div>
        </form>
      </div>}

      {!loading&&activeTab==="drafts"&&<div className="catalog-panel-body">
        <div className="catalog-list-heading"><div><h3>Brouillons enregistrés</h3><p>Chaque brouillon reste associé au membre qui l'a créé.</p></div><strong>{savedDrafts.length}</strong></div>
        {savedDrafts.map(item=><article className="catalog-list-row" key={item.id}><div><strong>{item.payload?.name||"Produit sans nom"}</strong><small>{categories.find(category=>category.slug===item.payload?.category)?.name||item.payload?.category||"Catégorie à renseigner"} · Modifié le {new Date(item.updated_at).toLocaleString("fr-HT")}</small></div><div className="catalog-row-actions"><button type="button" className="text-button" disabled={busy} onClick={()=>openDraft(item)}>Reprendre</button><button type="button" className="text-button" disabled={busy} onClick={()=>removeDraft(item.id)}>Supprimer</button></div></article>)}
        {!savedDrafts.length&&<p className="catalog-empty">Aucun brouillon enregistré.</p>}
        <button type="button" className="account-submit catalog-create-shortcut" onClick={()=>{setDraft(emptyDraft);setDraftId("");setActiveTab("create");}}>Créer une nouvelle fiche</button>
      </div>}

      {!loading&&activeTab==="published"&&<div className="catalog-panel-body">
        {editingProduct?(
          <div className="catalog-editor-panel">
            <div className="catalog-list-heading"><div><h3>Modifier la fiche</h3><p>{editingProduct.name}</p></div><button type="button" className="text-button" disabled={busy} onClick={()=>{setEditingProduct(null);setEditForm(null);setEditImage(null);setResults([]);}}>Fermer</button></div>
            <div className="catalog-image-tools"><div><strong>Photo principale</strong><small>Une nouvelle photo importée remplacera la photo principale actuelle.</small></div><button type="button" className="text-button" disabled={busy||searchBusy||(editForm?.name||"").trim().length<2} onClick={()=>searchImages("edit",1)}>{searchBusy&&imageTarget==="edit"?"Recherche…":"Rechercher une photo"}</button></div>
            {imageTarget==="edit"&&results.length>0&&<ImageResults results={results} busy={busy} onChoose={importImage} page={resultPage} total={resultTotal} searchBusy={searchBusy} onPage={page=>searchImages("edit",page)}/>}
            {editImage?.imageUrl&&<ImagePreview imageUrl={editImage.imageUrl} creator={editImage.imageCreator} license={editImage.imageLicense} sourceUrl={editImage.imageSourceUrl} licenseUrl={editImage.imageLicenseUrl}/>}
            <form className="account-form catalog-form" onSubmit={savePublishedProduct}>
              <div className="form-two"><label>Nom du produit<input required maxLength={180} value={editForm.name} onChange={event=>updateEdit("name",event.target.value)}/></label><label>Catégorie<select required value={editForm.category} onChange={event=>updateEdit("category",event.target.value)}><option value="">Choisir une catégorie</option>{categories.map(category=><option key={category.slug} value={category.slug}>{category.name}</option>)}</select></label></div>
              <div className="form-two"><label>Prix de vente (HTG)<input type="number" min="0" step="0.01" required value={editForm.price} onChange={event=>updateEdit("price",event.target.value)}/></label><label>Prix normal<input type="number" min="0" step="0.01" value={editForm.oldPrice} onChange={event=>updateEdit("oldPrice",event.target.value)}/></label></div>
              <label>Description<textarea maxLength={2000} rows={4} value={editForm.description} onChange={event=>updateEdit("description",event.target.value)}/></label>
              <label className="catalog-active-toggle"><input type="checkbox" checked={editForm.isActive} onChange={event=>updateEdit("isActive",event.target.checked)}/> Fiche active et publiée dans le catalogue</label>
              <p className="catalog-separation-note">Le stock et les seuils d'alerte ne sont pas modifiables dans cet espace. Ils relèvent de l'inventaire.</p>
              <div className="catalog-form-actions"><button type="submit" className="account-submit" disabled={busy}>{busy?"Enregistrement…":"Enregistrer les modifications"}</button></div>
            </form>
          </div>
        ):(
          <>
            <form className="catalog-toolbar" onSubmit={event=>{event.preventDefault();void loadWorkspace({page:1,query:publishedSearch,filter:publishedFilter});}}>
              <label>Rechercher un produit<input type="search" value={publishedSearch} onChange={event=>setPublishedSearch(event.target.value)} placeholder="Nom ou catégorie"/></label>
              <label>État<select value={publishedFilter} onChange={event=>{const filter=event.target.value;setPublishedFilter(filter);void loadWorkspace({page:1,query:publishedSearch,filter});}}><option value="all">Tous</option><option value="active">Actifs</option><option value="inactive">Masqués</option></select></label>
              <button type="submit" className="text-button" disabled={busy}>Rechercher</button>
            </form>
            <div className="catalog-published-list">
              {visibleProducts.map(product=><article className="catalog-list-row catalog-published-row" key={product.id}><div className="catalog-product-identity">{product.image_url&&<img src={product.image_url} alt="" loading="lazy"/>}<div><strong>{product.name}</strong><small>{product.category} · {money.format(Number(product.price||0))}</small><span className={product.is_active?"catalog-state is-active":"catalog-state"}>{product.is_active?"Actif":"Masqué"}</span></div></div><button type="button" className="text-button" disabled={busy} onClick={()=>beginEdit(product)}>Modifier</button></article>)}
              {!visibleProducts.length&&<p className="catalog-empty">Aucun produit ne correspond à cette recherche.</p>}
            </div>
            <div className="catalog-pagination">
              <button type="button" className="text-button" disabled={busy||productsPage<=1} onClick={()=>void loadWorkspace({page:productsPage-1})}>Précédent</button>
              <small>Page {productsPage} sur {Math.max(1,Math.ceil(productsTotal/productsPageSize))} · {productsTotal} produit(s)</small>
              <button type="button" className="text-button" disabled={busy||productsPage>=Math.max(1,Math.ceil(productsTotal/productsPageSize))} onClick={()=>void loadWorkspace({page:productsPage+1})}>Suivant</button>
            </div>
          </>
        )}
      </div>}
    </section>
  );
}

function ImageResults({results,busy,onChoose,page,total,searchBusy,onPage}) {
  return <><div className="catalog-image-results">{results.map(image=><article className="catalog-image-result" key={image.id}><img src={image.thumbnail} alt={image.title||"Photo de produit"} loading="lazy"/><div><strong>{image.title}</strong><small>{image.creator} · {image.license?.toUpperCase()} {image.licenseVersion}</small>{image.sourceUrl&&<a href={image.sourceUrl} target="_blank" rel="noopener noreferrer">Consulter la provenance</a>}</div><button type="button" className="text-button" disabled={busy} onClick={()=>onChoose(image)}>Importer</button></article>)}</div><div className="catalog-pagination"><button type="button" className="text-button" disabled={searchBusy||page<=1} onClick={()=>onPage(page-1)}>Précédent</button><small>Page {page} · {total} résultat(s)</small><button type="button" className="text-button" disabled={searchBusy||page*20>=total} onClick={()=>onPage(page+1)}>Suivant</button></div></>;
}

function ImagePreview({imageUrl,creator,license,sourceUrl,licenseUrl}) {
  return <div className="catalog-image-preview"><img src={imageUrl} alt="Aperçu de la photo importée"/><div><strong>Photo importée et hébergée dans le marché</strong><small>{creator||"Auteur non précisé"} · {license||"Licence non précisée"}</small>{sourceUrl&&<a href={sourceUrl} target="_blank" rel="noopener noreferrer">Source originale</a>}{licenseUrl&&<a href={licenseUrl} target="_blank" rel="noopener noreferrer">Conditions de licence</a>}</div></div>;
}

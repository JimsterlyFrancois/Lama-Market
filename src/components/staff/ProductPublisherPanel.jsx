import { useEffect, useState } from "react";
import { getAccessToken } from "../../lib/auth-client";
import { useRealtimeSync } from "../../lib/useRealtimeSync";
import {
  getStaffCatalog, adminCreateProduct, adminUpdateProduct, getProductImageUploadUrl,
  searchProductImages, adminImportProductImage, adminAddProductImage,
  adminSetPrimaryProductImage, adminDeleteProductImage,
} from "../../lib/commerce";

const emptyForm = {
  name:"",category:"",price:"",oldPrice:"",description:"",sku:"",
  imageUrl:"",imageKey:"",imageAttribution:"",imageSourceTitle:"",
  imageSourceCreator:"",imageSourceUrl:"",imageLicenseLabel:"",imageLicenseUrl:"",
};
const money=new Intl.NumberFormat("fr-HT",{style:"currency",currency:"HTG",maximumFractionDigits:2});

export default function ProductPublisherPanel(){
  const [catalog,setCatalog]=useState({products:[],categories:[]});
  const [form,setForm]=useState(emptyForm);
  const [editingId,setEditingId]=useState("");
  const [editingIsActive,setEditingIsActive]=useState(false);
  const [results,setResults]=useState([]);
  const [page,setPage]=useState(1);
  const [pageCount,setPageCount]=useState(1);
  const [searchBusy,setSearchBusy]=useState(false);
  const [selectedImageId,setSelectedImageId]=useState("");
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [notice,setNotice]=useState("");

  async function loadCatalog(){
    try{const token=await getAccessToken();setCatalog(await getStaffCatalog({data:{token}}));}
    catch(error){setNotice(error.message||"Le catalogue est momentanément indisponible.");}
    finally{setLoading(false);}
  }
  useEffect(()=>{void loadCatalog();},[]);
  useRealtimeSync(loadCatalog);

  function setField(key,value){setForm(current=>({...current,[key]:value}));}
  async function searchImages(nextPage=1){
    const query=form.name.trim();
    if(query.length<2){setNotice("Saisissez d'abord le nom du produit.");return;}
    setSearchBusy(true);setNotice("");
    try{
      const token=await getAccessToken();
      const data=await searchProductImages({data:{token,query,page:nextPage}});
      setResults(data.results||[]);setPage(data.page||nextPage);setPageCount(data.pageCount||1);
      if(!data.results?.length)setNotice("Aucune image trouvée. Essayez un nom plus précis.");
    }catch(error){setNotice(error.message||"La recherche d'images a échoué.");}
    finally{setSearchBusy(false);}
  }
  async function chooseImage(image){
    setSelectedImageId(image.id);setBusy(true);setNotice("");
    try{
      const token=await getAccessToken();
      const imported=await adminImportProductImage({data:{token,imageId:image.id}});
      if(editingId){
        await adminAddProductImage({data:{token,productId:editingId,storageKey:imported.key,altText:form.name||imported.title,isPrimary:true,
          sourceAttribution:imported.attribution,sourceTitle:imported.title,sourceCreator:imported.creator,
          sourceUrl:imported.sourceUrl,licenseLabel:imported.license,licenseUrl:imported.licenseUrl}});
        setForm(current=>({...current,imageUrl:imported.publicUrl,imageKey:""}));
        await loadCatalog();setNotice("Photo importée et ajoutée à la galerie.");
      }else{
        setForm(current=>({...current,imageUrl:imported.publicUrl,imageKey:imported.key,imageAttribution:imported.attribution||"",
          imageSourceTitle:imported.title||"",imageSourceCreator:imported.creator||"",imageSourceUrl:imported.sourceUrl||"",
          imageLicenseLabel:imported.license||"",imageLicenseUrl:imported.licenseUrl||""}));
        setNotice("Photo importée dans le stockage de Lama Market. Vérifiez sa correspondance avant l'enregistrement.");
      }
    }catch(error){setNotice(error.message||"Impossible d'importer cette photo.");}
    finally{setBusy(false);setSelectedImageId("");}
  }
  async function uploadImage(event){
    const file=event.target.files?.[0];if(!file)return;
    setBusy(true);setNotice("");
    try{
      const token=await getAccessToken();
      const signed=await getProductImageUploadUrl({data:{token,contentType:file.type,size:file.size}});
      const response=await fetch(signed.uploadUrl,{method:"PUT",headers:signed.headers,body:file});
      if(!response.ok)throw new Error("Le transfert de l'image a échoué.");
      if(editingId){
        await adminAddProductImage({data:{token,productId:editingId,storageKey:signed.key,altText:form.name,isPrimary:true}});
        setForm(current=>({...current,imageUrl:signed.publicUrl,imageKey:"",imageAttribution:""}));
        await loadCatalog();
      }else setForm(current=>({...current,imageUrl:signed.publicUrl,imageKey:signed.key,imageAttribution:""}));
      setNotice("Image enregistrée dans le stockage de Lama Market.");
    }catch(error){setNotice(error.message||"Impossible d'envoyer cette image.");}
    finally{setBusy(false);event.target.value="";}
  }
  function editProduct(product){
    setEditingId(product.id);
    setEditingIsActive(Boolean(product.is_active));
    setForm({...emptyForm,name:product.name||"",category:product.category||"",price:String(product.price??""),
      oldPrice:product.old_price==null?"":String(product.old_price),description:product.description||"",sku:product.sku||"",imageUrl:product.image_url||""});
    setResults([]);setNotice("Vous modifiez « "+product.name+" ».");
  }
  function cancelEdit(){
    setEditingId("");setEditingIsActive(false);setForm({...emptyForm,category:catalog.categories[0]?.slug||""});setResults([]);setPage(1);setNotice("");
  }
  async function saveProduct(publish){
    const shouldPublish = editingId ? (publish || editingIsActive) : publish;
    if(!form.name.trim()||!form.category||form.price===""||!Number.isFinite(Number(form.price))||Number(form.price)<0){
      setNotice("Saisissez un nom, une catégorie et un prix valide.");return;
    }
    setBusy(true);setNotice("");
    try{
      const token=await getAccessToken();
      if(editingId){
        await adminUpdateProduct({data:{token,productId:editingId,name:form.name,category:form.category,price:Number(form.price),
          oldPrice:form.oldPrice===""?null:Number(form.oldPrice),description:form.description,imageUrl:form.imageUrl,sku:form.sku,isActive:shouldPublish}});
      }else{
        await adminCreateProduct({data:{token,name:form.name,category:form.category,price:Number(form.price),
          oldPrice:form.oldPrice===""?null:Number(form.oldPrice),description:form.description,imageUrl:form.imageUrl,
          imageKey:form.imageKey,imageAttribution:form.imageAttribution,imageSourceTitle:form.imageSourceTitle,
          imageSourceCreator:form.imageSourceCreator,imageSourceUrl:form.imageSourceUrl,imageLicenseLabel:form.imageLicenseLabel,
          imageLicenseUrl:form.imageLicenseUrl,sku:form.sku,stock:0,lowStockThreshold:5,isActive:publish}});
      }
      await loadCatalog();cancelEdit();
      setNotice(shouldPublish?"Fiche enregistrée dans la boutique.":"Brouillon enregistré. Vous pourrez le publier après vérification.");
    }catch(error){setNotice(error.message||"Impossible d'enregistrer le produit.");}
    finally{setBusy(false);}
  }
  async function togglePublication(product){
    setBusy(true);setNotice("");
    try{
      const token=await getAccessToken();
      await adminUpdateProduct({data:{token,productId:product.id,name:product.name,category:product.category,price:Number(product.price),
        oldPrice:product.old_price==null?null:Number(product.old_price),description:product.description||"",imageUrl:product.image_url||"",isActive:!product.is_active}});
      await loadCatalog();setNotice(product.is_active?"Produit masqué de la boutique.":"Produit publié dans la boutique.");
    }catch(error){setNotice(error.message||"Impossible de modifier la publication.");}
    finally{setBusy(false);}
  }
  async function setPrimaryImage(imageId){
    setBusy(true);try{const token=await getAccessToken();await adminSetPrimaryProductImage({data:{token,imageId}});
      await loadCatalog();setNotice("Photo principale mise à jour.");
    }catch(error){setNotice(error.message||"Impossible de modifier la photo principale.");}finally{setBusy(false);}
  }
  async function removeImage(imageId){
    if(!window.confirm("Retirer cette photo de la galerie ?"))return;
    setBusy(true);try{const token=await getAccessToken();await adminDeleteProductImage({data:{token,imageId}});
      await loadCatalog();setNotice("Photo retirée de la galerie.");
    }catch(error){setNotice(error.message||"Impossible de retirer la photo.");}finally{setBusy(false);}
  }

  return <section className="commerce-panel staff-section product-publisher-panel">
    <div className="staff-section-heading"><div><span className="section-kicker">CATALOGUE</span><h2>Préparer et publier un produit</h2></div><span className="staff-count">{catalog.products.length}</span></div>
    <p className="muted-note">Recherchez une photo si vous n'en avez pas. La photo choisie est copiée dans le stockage de Lama Market et reste visible au client directement dans la boutique.</p>
    {notice&&<p className="muted-note" role="status" aria-live="polite">{notice}</p>}
    <form className="account-form" onSubmit={event=>{event.preventDefault();void saveProduct(false);}}>
      <div className="form-two">
        <label>Nom du produit<input required maxLength={180} value={form.name} onChange={event=>{setField("name",event.target.value);setResults([]);}}/></label>
        <label>Catégorie<select required value={form.category} onChange={event=>setField("category",event.target.value)}><option value="">Choisir une catégorie</option>{catalog.categories.map(item=><option key={item.slug} value={item.slug}>{item.name}</option>)}</select></label>
      </div>
      <div className="product-image-search-toolbar">
        <div><strong>Vous n'avez pas de bonne photo ?</strong><small>Recherchez des images par nom. Vérifiez la photo, l'auteur et la licence avant importation.</small></div>
        <button type="button" className="account-submit" disabled={searchBusy||busy||form.name.trim().length<2} onClick={()=>void searchImages(1)}>{searchBusy?"Recherche…":"Rechercher des photos"}</button>
      </div>
      {results.length>0&&<>
        <div className="product-image-results" aria-label="Résultats de la recherche d'images">
          {results.map(image=><article className="product-image-result" key={image.id}>
            <img src={image.thumbnail} alt={image.title} loading="lazy"/>
            <div className="product-image-result-info"><strong>{image.title}</strong><small>{image.creator} · {image.license.toUpperCase()} {image.licenseVersion}</small>
              {image.sourceUrl&&<a href={image.sourceUrl} target="_blank" rel="noopener noreferrer">Voir la source originale</a>}
            </div>
            <button type="button" className="account-submit" disabled={busy} onClick={()=>void chooseImage(image)}>{selectedImageId===image.id?"Importation…":"Importer"}</button>
          </article>)}
        </div>
        <div className="staff-section-heading"><small>Page {page} sur {pageCount}</small>
          <div><button type="button" className="text-button" disabled={searchBusy||page<=1} onClick={()=>void searchImages(page-1)}>Précédents</button>
            <button type="button" className="text-button" disabled={searchBusy||page>=pageCount} onClick={()=>void searchImages(page+1)}>Suivants</button></div>
        </div>
      </>}
      <div className="form-two">
        <label>Prix de vente (HTG)<input type="number" min="0" step="0.01" required value={form.price} onChange={event=>setField("price",event.target.value)}/></label>
        <label>Prix normal (HTG, facultatif)<input type="number" min="0" step="0.01" value={form.oldPrice} onChange={event=>setField("oldPrice",event.target.value)}/></label>
      </div>
      <div className="form-two">
        <label>Référence / SKU<input maxLength={80} value={form.sku} onChange={event=>setField("sku",event.target.value)}/></label>
        <label>Autre image (JPG, PNG ou WebP)<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={uploadImage}/></label>
      </div>
      <label>Description<textarea maxLength={2000} value={form.description} onChange={event=>setField("description",event.target.value)}/></label>
      {form.imageUrl&&<div className="admin-image-preview"><img src={form.imageUrl} alt={"Aperçu de "+form.name}/><span>Photo associée à la fiche</span></div>}
      {form.imageAttribution&&<small className="product-image-credit">{form.imageAttribution}</small>}
      <div className="staff-section-heading"><div><strong>{editingId?"Modifier la fiche":"Enregistrer une fiche"}</strong></div><div>
        {editingId&&<button type="button" className="text-button" disabled={busy} onClick={cancelEdit}>Annuler</button>}
        <button type="submit" className="text-button" disabled={busy}>{editingId?"Enregistrer les modifications":"Enregistrer comme brouillon"}</button>
        <button type="button" className="account-submit" disabled={busy} onClick={()=>void saveProduct(true)}>Publier le produit</button>
      </div></div>
    </form>
    <div className="staff-section-heading"><div><span className="section-kicker">FICHES ENREGISTRÉES</span><h2>Produits et brouillons</h2></div></div>
    {loading&&<p className="muted-note">Chargement du catalogue…</p>}
    {!loading&&catalog.products.map(product=><article className="admin-product-card" key={product.id}>
      <div className="admin-product-line">
        {product.image_url?<img src={product.image_url} alt={product.name}/>:<div className="cart-placeholder">LM</div>}
        <div className="admin-product-info"><strong>{product.name}</strong><small>{product.category_name||product.category} · {money.format(Number(product.price)||0)} · {(product.images||[]).length} photo(s)</small><small>{product.is_active?"Publié":"Brouillon"}</small></div>
        <button type="button" className="text-button" disabled={busy} onClick={()=>editProduct(product)}>Modifier</button>
        <button type="button" className="text-button" disabled={busy} onClick={()=>void togglePublication(product)}>{product.is_active?"Masquer":"Publier"}</button>
      </div>
      {(product.images||[]).length>0&&<div className="admin-product-gallery">{product.images.map(image=><div className="admin-gallery-item" key={image.id}>
        {image.url&&<img src={image.url} alt={image.altText||product.name}/>}<span>{image.isPrimary?"Principale":"Secondaire"}</span>
        {image.sourceAttribution&&<small>{image.sourceAttribution}</small>}
        {image.sourceUrl&&<a href={image.sourceUrl} target="_blank" rel="noopener noreferrer">Source</a>}
        {!image.isPrimary&&<button type="button" className="text-button" disabled={busy} onClick={()=>void setPrimaryImage(image.id)}>Définir principale</button>}
        <button type="button" className="text-button" disabled={busy} onClick={()=>void removeImage(image.id)}>Retirer</button>
      </div>)}</div>}
    </article>)}
    {!loading&&!catalog.products.length&&<p className="muted-note">Aucun produit enregistré.</p>}
  </section>;
}

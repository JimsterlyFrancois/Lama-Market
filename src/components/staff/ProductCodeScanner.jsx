import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff } from "lucide-react";
const FORMATS=["qr_code","ean_13","ean_8","upc_a","upc_e","code_128","code_39","itf","codabar"];
export default function ProductCodeScanner({onCode,disabled}){
 const videoRef=useRef(null),streamRef=useRef(null),frameRef=useRef(0);
 const [open,setOpen]=useState(false),[error,setError]=useState("");
 useEffect(()=>{
  if(!open)return;let stopped=false;const Detector=window.BarcodeDetector;
  if(!Detector){setError("Scan caméra non pris en charge. Saisissez le code manuellement.");return;}
  let detector;try{detector=new Detector({formats:FORMATS});}catch{setError("Formats de code non pris en charge.");return;}
  navigator.mediaDevices?.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false}).then(stream=>{
   if(stopped){stream.getTracks().forEach(t=>t.stop());return;}streamRef.current=stream;
   if(videoRef.current){videoRef.current.srcObject=stream;videoRef.current.play().catch(()=>{});}
   const scan=async()=>{if(stopped)return;if(videoRef.current?.readyState>=2){try{const codes=await detector.detect(videoRef.current);if(codes[0]?.rawValue){onCode(codes[0].rawValue,codes[0].format);setOpen(false);return;}}catch{}}
    if(!stopped)frameRef.current=requestAnimationFrame(scan);};
   frameRef.current=requestAnimationFrame(scan);
  }).catch(()=>setError("Caméra indisponible ou accès refusé. Saisissez le code manuellement."));
  return()=>{stopped=true;cancelAnimationFrame(frameRef.current);streamRef.current?.getTracks().forEach(t=>t.stop());streamRef.current=null;};
 },[open,onCode]);
 return <div className="product-code-scanner"><button type="button" className="account-submit" disabled={disabled} onClick={()=>{setError("");setOpen(v=>!v);}}>{open?<CameraOff size={16}/>:<Camera size={16}/>} {open?"Fermer le scanner":"Scanner QR / code-barres"}</button>
 {open&&<div className="product-scanner-preview"><video ref={videoRef} muted playsInline/><small>Placez le code devant la caméra.</small></div>}{error&&<p className="muted-note" role="status">{error}</p>}</div>;
}
// Fetch the browser configuration from Firebase Hosting, not from this repository.
const configURL='https://livingroom-settings-q7m38.web.app/config.json';
let request;
export function loadFirebaseConfig(){
 if(request)return request;
 request=(async()=>{
   if(!configURL)throw Error('尚未設定 Firebase 網頁設定檔網址。');
   const endpoint=new URL(configURL);
   if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.hash)throw Error('設定檔網址無效。');
   let timeout;
   const controller=typeof AbortController==='function'?new AbortController():null;
   try{
     const response=await Promise.race([
       fetch(endpoint.href,{mode:'cors',credentials:'omit',cache:'no-cache',...(controller?{signal:controller.signal}:{})}),
       new Promise((_,reject)=>{timeout=setTimeout(()=>{controller?.abort();reject(Error('無法載入 Firebase 網頁設定檔。'));},8000);})
     ]);
     if(!response.ok)throw Error('無法載入 Firebase 網頁設定檔。');
     const raw=await response.json();
     if(!raw||!['apiKey','authDomain','projectId','appId'].every(k=>typeof raw[k]==='string'&&raw[k].trim()))throw Error('Firebase 網頁設定檔不完整。');
     const fields=['apiKey','authDomain','projectId','appId','messagingSenderId','storageBucket','databaseURL','measurementId'];
     return Object.freeze(Object.fromEntries(fields.filter(k=>typeof raw[k]==='string').map(k=>[k,raw[k]])));
   }finally{clearTimeout(timeout);}
 })().catch(error=>{request=null;throw error;});
 return request;
}

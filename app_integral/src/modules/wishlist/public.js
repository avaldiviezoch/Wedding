import { decodeWishlistShare, parseWishlistLiveShare, giftPresentation } from './share-link.js?v=4';

const LIVE_API='https://migrandia-wishlist-live-dev.avaldiviezoch.workers.dev';
const LEGACY_API='https://migrandia-wishlist-gifts-dev.avaldiviezoch.workers.dev';
const $=id=>document.getElementById(id);
function node(tag,cls='',value=''){
  const el=document.createElement(tag);if(cls)el.className=cls;
  if(value)el.textContent=value;return el;
}
async function legacyHash(snapshot) {
  const bytes=new TextEncoder().encode(snapshot);
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
let state={live:false,listId:'',event:'',gifts:[],purchased:new Set(),online:false,privatePreview:false};
let purchaseInFlight=false;
let refreshEpoch=0;
const confirmedPurchases=new Map();
function applyPurchaseStatus(values, mode) {
  const scope=mode+':'+state.listId;
  const pending=confirmedPurchases.get(scope)||new Set();
  state.purchased=new Set([...values.map(String),...pending]);
}
function showFirebaseGifts(gifts, options={}) {
  if (!Array.isArray(gifts)) return;
  if(purchaseInFlight)return;
  state.gifts=gifts;
  state.live=true;
  state.privatePreview=true;
  state.online=false;
  render();
  $('purchaseNotice').textContent=options.published
    ? 'Regalos guardados. Verificando la actualización pública…'
    : 'Regalos guardados en Mi Gran Día. Vista de administración; la sincronización pública está pendiente.';
}
// Randomize presentation only. Keep original indexes for legacy purchase APIs.
const displayRanks = new Map();
function displayGifts() {
  return state.gifts.map((gift,index) => {
    const id = state.live ? String(gift.id) : String(index);
    const key = (state.live ? 'live:' : 'legacy:') + id;
    if (!displayRanks.has(key)) displayRanks.set(key, Math.random());
    return {gift,index,id,rank:displayRanks.get(key)};
  }).sort((a,b)=>a.rank-b.rank || a.index-b.index);
}
function render() {
  const host=$('cards');host.replaceChildren();
  $('eventName').textContent=state.event||'Nuestra celebración';
  $('count').textContent=state.gifts.length+(state.gifts.length===1?' regalo':' regalos');
  document.title='Regalos de '+(state.event||'Nuestra celebración')+' · Mi Gran Día';
  if(!state.gifts.length){host.append(node('p','empty','Todavía no hay regalos publicados.'));return;}
  displayGifts().forEach(({gift,id})=>{
    const card=node('article','gift-card');
    const isBought=state.purchased.has(id);
    if(isBought)card.classList.add('is-purchased');
    const media=node('div','media');
    if(gift.image){
      const image=node('img');image.src=gift.image;image.alt=gift.name;image.loading='lazy';image.referrerPolicy='no-referrer';
      image.addEventListener('error',()=>image.replaceWith(node('span','placeholder','♡')),{once:true});
      media.append(image);
    }else media.append(node('span','placeholder','♡'));
    const body=node('div','body');
    const presentation=giftPresentation(gift);
    if(presentation.preference){
      const note=node('strong','gift-preference',presentation.preference);
      note.style.cssText='display:block;background:#f4eee3;color:#594a32;padding:8px 10px;border-radius:8px;font-size:14px;overflow-wrap:anywhere';
      body.append(note);
    }
    body.append(node('span','shop',gift.shop||'Tienda'),node('h3','',gift.name));
    if(presentation.description)body.append(node('div','description',presentation.description));
    if(gift.price)body.append(node('strong','price',gift.price));
    const actions=node('div','gift-actions');
    const link=node('a','link','Ir al regalo ↗');link.href=gift.url;link.target='_blank';link.rel='noopener noreferrer';
    const button=node('button','purchase-button',isBought?'✓ Regalo comprado':'Marcar como comprado');
    button.type='button';button.disabled=isBought||!state.online;
    button.onclick=()=>void purchase(id);
    actions.append(link,button);body.append(actions);card.append(media,body);host.append(card);
  });
}
async function refreshList() {
  if(purchaseInFlight)return;
  const epoch=++refreshEpoch;
  const endpoint=new URL('/api/list',LIVE_API);endpoint.searchParams.set('list',state.listId);
  const response=await fetch(endpoint,{cache:'no-store',headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok||!result.ok||!Array.isArray(result.gifts))throw new Error(result.error||'La lista no está publicada.');
  if(epoch!==refreshEpoch||purchaseInFlight)return;
  state.event=String(result.event||'Nuestra celebración');
  state.gifts=result.gifts;applyPurchaseStatus(result.purchased||[],'live');state.online=true;state.privatePreview=false;
  render();$('purchaseNotice').textContent='';
}
async function refreshLegacy() {
  if(purchaseInFlight)return;
  const epoch=++refreshEpoch;
  const endpoint=new URL('/api/status',LEGACY_API);endpoint.searchParams.set('list',state.listId);
  const response=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(10000)});
  const result=await response.json();
  if(!response.ok||!result.ok)throw new Error('Sin conexión con compras');
  if(epoch!==refreshEpoch||purchaseInFlight)return;
  applyPurchaseStatus(result.purchased||[],'legacy');state.online=true;render();
  if($('purchaseNotice').textContent.includes('registro de compras'))$('purchaseNotice').textContent='';
}
async function purchase(giftId) {
  if(purchaseInFlight||!state.online||state.purchased.has(giftId))return;
  purchaseInFlight=true;
  ++refreshEpoch;
  if(!confirm('¿Confirmas que ya compraste este regalo? Los demás invitados lo verán como comprado.')){purchaseInFlight=false;return;}
  state.online=false;render();
  $('purchaseNotice').textContent='Registrando compra…';
  const endpoint=new URL('/api/purchase',state.live?LIVE_API:LEGACY_API);
  const body=state.live?{list:state.listId,id:giftId}:{list:state.listId,index:Number(giftId)};
  try {
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!result.ok)throw new Error(result.error||'Error al registrar');
    const scope=(state.live?'live':'legacy')+':'+state.listId;
    if(!confirmedPurchases.has(scope))confirmedPurchases.set(scope,new Set());
    confirmedPurchases.get(scope).add(giftId);
    state.purchased.add(giftId);
    $('purchaseNotice').textContent='¡Gracias! El regalo quedó marcado como comprado.';
  }catch{ $('purchaseNotice').textContent='No se pudo registrar la compra. Inténtalo de nuevo.'; }
  finally{purchaseInFlight=false;state.online=true;render();}
}
async function main() {
  const fragment=location.hash.slice(1);
  const friendlySlug=new URLSearchParams(location.search).get('boda')||'';
  let id=parseWishlistLiveShare(fragment);
  if(friendlySlug && !fragment){
    if(!/^[a-z0-9-]{2,90}$/.test(friendlySlug)) throw new Error('El enlace de boda no es válido.');
    const response=await fetch(new URL('/api/resolve?slug='+encodeURIComponent(friendlySlug),LIVE_API),{headers:{Accept:'application/json'}});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok||!/^[a-f0-9]{64}$/.test(data.list||'')) throw new Error('No se encontró la lista de regalos. Comprueba que esté publicada.');
    id=data.list;
  }
  state.live=Boolean(id);
  state.listId=id||(await legacyHash(fragment));
  if(id){
    // Login and the public list load independently: a broken Worker must NOT
    // prevent the Firebase button from receiving its click handler.
    const load=refreshList().catch(()=>{
      state.online=false;render();
      $('purchaseNotice').textContent='No se pudo cargar la lista actual. Verifica que el servicio de Wishlist esté activo.';
    });
    try {
      const editor=await import('./public-editor.js?v=11-v3-candidate');
      editor.initWishlistPublicEditor(id,(gifts,options)=>{
        showFirebaseGifts(gifts,options);
        if(options?.published){
          void refreshList().catch(()=>{
            $('purchaseNotice').textContent='Guardado en Mi Gran Día, pero no se pudo verificar la publicación pública.';
          });
        }
      });
    } catch(error) {
      $('purchaseNotice').textContent='El inicio de sesión no se pudo cargar. Actualiza la página e inténtalo de nuevo.';
      console.warn('Wishlist Firebase initialization failed',error);
    }
    await load;
  }else{
    let legacyGifts=[];
    try {
      const data=await decodeWishlistShare(fragment);
      state.event=data.event;state.gifts=data.gifts;legacyGifts=data.gifts;
      state.online=false;render();
    }catch(error){
      $('error').hidden=false;
      $('error').textContent=error.message||'Enlace no válido';
      return;
    }
    // Load the Firebase editor immediately without waiting on either Worker.
    if(legacyGifts.length){
      try {
        const editor=await import('./public-editor.js?v=11-v3-candidate');
        editor.initWishlistPublicEditor('',(gifts,options)=>{
          showFirebaseGifts(gifts,options);
          if(options?.published){
            void refreshList().catch(()=>{
              $('purchaseNotice').textContent='Guardado en Mi Gran Día, pero no se pudo verificar la publicación pública.';
            });
          }
        },{legacyListId:state.listId,legacyGifts});
      } catch(error) {
        $('purchaseNotice').textContent='El inicio de sesión no se pudo cargar. Actualiza la página e inténtalo de nuevo.';
        console.warn('Wishlist Firebase legacy login failed',error);
      }
    }
    // A previous URL may now have a live published alias. Try it without
    // blocking authentication and preserve its original card data on failure.
    void (async()=>{
      try{
        state.live=true;
        await refreshList();
      }catch{
        if(state.privatePreview) return;
        state.live=false;
        state.gifts=legacyGifts;
        render();
        try{await refreshLegacy();}
        catch{
          state.online=false;render();
          $('purchaseNotice').textContent='El registro de compras no está conectado. Podrás marcar regalos cuando se active el servicio.';
        }
      }
    })();
  }
  window.addEventListener('focus',()=>{
    if(!purchaseInFlight)void (state.live?refreshList():refreshLegacy()).catch(()=>{if(!purchaseInFlight){state.online=false;render();}});
  });
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&!purchaseInFlight)void(state.live?refreshList():refreshLegacy()).catch(()=>{if(!purchaseInFlight){state.online=false;render();}});
  });
}
void main().catch(error=>{ $('error').hidden=false;$('error').textContent=error.message||'No se pudo abrir la lista.'; });

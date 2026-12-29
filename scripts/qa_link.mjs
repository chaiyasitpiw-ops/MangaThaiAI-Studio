import {fetchMangaFromUrl} from '../web_app/js/url-fetcher.js';
const url='https://www.peppercarrot.com/en/webcomic/ep06_The-Potion-Contest.html';
const endpoint='https://mangathai-x-worker.chaiyasit120354.workers.dev';
const nativeFetch=globalThis.fetch;
globalThis.fetch=async (input, init)=>{
  if (!String(input).startsWith(endpoint+'/extract?')) throw Error('Only checking the deployed import endpoint');
  const res=await nativeFetch(input,init);
  console.log('EXTRACT',res.status);
  return res;
};
try {
 const chapter=await fetchMangaFromUrl(url,endpoint);
 console.log('HANRU_SITE',JSON.stringify({title:chapter.title,images:chapter.images.slice(0,14),count:chapter.images.length}));
} catch(e){console.log('HANRU_IMPORT_ERROR',e.message.slice(0,240));}

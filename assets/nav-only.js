/* Navigation behaviour only on legacy reader pages without site.js.
   No analytics, registration, requests or storage. */
(()=>{
 const header=document.querySelector('.site-header'),nav=header?.querySelector('#main-nav'),menu=header?.querySelector('.menu-btn');
 if(!nav||!menu)return;
 document.body.classList.add('sk8-unified-ux');header.classList.add('sk8-unified-header');
 const css=document.createElement('link');css.rel='stylesheet';css.href='/assets/sk8-unified-ux.css?v=1';document.head.appendChild(css);
 const row=header.querySelector('.header-row');
 const join=nav.querySelector('a.nav-join');
 if(join){join.className='edition-header-join';join.textContent='Get the Friday email';row.insertBefore(join,menu);}
 const places=document.createElement('p');places.className='edition-localplaces';places.textContent='Cheadle · Cheadle Hulme · Gatley · Heald Green';row.insertBefore(places,menu);
 const utility=document.createElement('div');utility.className='global-search-utility';const search=document.createElement('a');search.href='/search/';search.className='global-search-toggle';search.setAttribute('aria-label','Search SK8 Scoop');search.innerHTML='<span class="sk8-search-glass" aria-hidden="true"></span>';utility.append(search);row.insertBefore(utility,menu);
 const items=[['Home','/'],['What’s New','/whats-new/'],['What’s On','/whats-on/'],['My SK8','/my-sk8/'],['Pocket Diary','/whats-on/calendar/'],['Friday Puzzle','/weekly-challenge/'],['Guides','/guides/'],['Explore SK8','/around-sk8/'],['Local Life','/updates/'],['Noticeboard','/noticeboard/']];
 const more=nav.querySelector('.nav-more'),label=menu.querySelector('span:last-child');
 const oldLinks=[...nav.querySelectorAll(':scope>a')];
 for(const [text,url] of items){
  let a=oldLinks.find(a=>a.getAttribute('href')===url);
  if(!a){a=document.createElement('a');a.href=url;}
  a.textContent=text;
  if(location.pathname.replace(/\/$/,'')===url.replace(/\/$/,'')){a.classList.add('active');a.setAttribute('aria-current','page');}
  nav.insertBefore(a,more);
 }
 // Extra page-specific original links stay reachable in More, not lost.
 for(const a of oldLinks){if(!items.some(([,url])=>a.getAttribute('href')===url))more?.querySelector('.nav-more-menu')?.append(a);}
 const compact=window.matchMedia('(max-width:1020px)');
 const setOpen=(open)=>{nav.classList.toggle('open',open);menu.setAttribute('aria-expanded',String(open));if(label)label.textContent=open?'Close':'Menu';};
 menu.addEventListener('click',()=>{const open=!nav.classList.contains('open');if(!open&&more)more.open=false;setOpen(open);});
 compact.addEventListener?.('change',()=>{if(more)more.open=false;setOpen(false);});
 document.addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(more?.open){more.open=false;more.querySelector('summary')?.focus();return;}if(nav.classList.contains('open')){setOpen(false);menu.focus();}});
 document.addEventListener('pointerdown',e=>{if(more?.open&&!more.contains(e.target))more.open=false;if(nav.classList.contains('open')&&!header.contains(e.target))setOpen(false);});
})();

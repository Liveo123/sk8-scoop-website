/* Navigation behaviour only on legacy reader pages without site.js.
   No analytics, registration, requests or storage. */
(()=>{
 const header=document.querySelector('.site-header'),nav=header?.querySelector('#main-nav'),menu=header?.querySelector('.menu-btn');
 if(!nav||!menu)return;
 const more=nav.querySelector('.nav-more'),label=menu.querySelector('span:last-child');
 const setOpen=(open)=>{nav.classList.toggle('open',open);menu.setAttribute('aria-expanded',String(open));if(label)label.textContent=open?'Close':'Menu';};
 menu.addEventListener('click',()=>setOpen(!nav.classList.contains('open')));
 document.addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(more?.open){more.open=false;more.querySelector('summary')?.focus();return;}if(nav.classList.contains('open')){setOpen(false);menu.focus();}});
 document.addEventListener('pointerdown',e=>{if(more?.open&&!more.contains(e.target))more.open=false;if(nav.classList.contains('open')&&!header.contains(e.target))setOpen(false);});
})();

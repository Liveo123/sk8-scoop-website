/* Presentation-only, opt-in. No new analytics, form handlers, storage or network. */
(() => {
  'use strict';
  const body=document.body;
  if(!body.classList.contains('sk8-approved-editorial')&&!body.classList.contains('sk8-landing-editorial'))return;
  const nav=document.querySelector('header #main-nav');
  if(nav){
    // Editorial header has its own 820px breakpoint. Reset an open mobile menu
    // on a breakpoint change or restored page; never carry it into a cold view.
    const narrow=window.matchMedia('(max-width:820px)');
    const button=document.querySelector('header .menu-btn');
    const closeMenu=()=>{
      nav.classList.remove('open');
      if(button){
        button.setAttribute('aria-expanded','false');
        const label=button.querySelector('span:last-child');
        if(label)label.textContent='Menu';else button.textContent='Menu';
      }
    };
    closeMenu();
    narrow.addEventListener('change',closeMenu);
    window.addEventListener('pageshow',e=>{if(e.persisted)closeMenu();});
    const more=nav.querySelector('.nav-more'), path=location.pathname.replace(/\/$/,'')||'/';
    [['Local life','/updates/'],['Noticeboard','/noticeboard/']].forEach(([label,href])=>{
      if(nav.querySelector('a[href="'+href+'"]'))return;
      const a=document.createElement('a');a.href=href;a.textContent=label;
      if(path===href.replace(/\/$/,''))a.setAttribute('aria-current','page');
      nav.insertBefore(a,more||null);
    });
  }
  // Original listing data, card, booking destination and controls remain intact. This
  // is explicitly archive photography of the venue, never claimed as today's event image.
  const tpl=document.getElementById('edition-bramall-photo');
  if(tpl){
    const host=document.querySelector('.whats-on-listings-section');
    const add=()=>{
      for(const card of host?.querySelectorAll('.event-listing-card[data-event-id="bramall-hall-musical-christmas-2027-01-02"]')||[]){
        if(card.querySelector('.edition-event-photo'))continue;
        const figure=tpl.content.firstElementChild?.cloneNode(true);
        if(figure)card.append(figure);
      }
    };
    add();if(host)new MutationObserver(add).observe(host,{childList:true,subtree:true});
  }
  // Presentation of exact <time datetime> supplied by existing event source.
  const diary=document.querySelector('[data-reader-first-events]');
  if(diary){
    const addDate=()=>{
      for(const time of diary.querySelectorAll('time.reader-first-date:not([data-edition-date])')){
        const original=time.textContent.trim(), parts=original.match(/^([^,\s]+),?\s+(\d{1,2})\s+(.+)$/);
        if(!parts)continue;
        time.dataset.editionDate='true';
        time.setAttribute('aria-label',original); time.replaceChildren();
        for(const [tag,text] of [['span',parts[1]],['strong',parts[2]],['span',parts[3]]]){
          const part=document.createElement(tag);part.textContent=text;part.setAttribute('aria-hidden','true');time.append(part);
        }
      }
    };
    addDate();new MutationObserver(addDate).observe(diary,{childList:true,subtree:true});
  }
})();

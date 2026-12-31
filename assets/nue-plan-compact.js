/* Opt-in presentation adapter; does not change saved data, booking destinations, tracking or consent. */
(() => {
  const root=document.body;
  if (!root?.classList.contains('nue-plan-compact')) return;
  const summary=(label)=>{const d=document.createElement('details');d.className='nue-compact-disclosure';const s=document.createElement('summary');s.textContent=label;d.append(s);return d};
  const primaryRow=(holder)=>{const row=document.createElement('div');row.className='nue-compact-primary';holder.prepend(row);return row};
  const officialNodes=new WeakMap();
  const eventRows=()=>{
    document.querySelectorAll('[data-sk8-event-actions]').forEach(holder=>{
      const save=holder.querySelector(':scope > .my-sk8-save');
      if(holder.hidden||!save||holder.querySelector(':scope > .nue-compact-disclosure'))return;
      const other=[...holder.querySelectorAll(':scope > .my-sk8-action')].filter(el=>el!==save);
      const note=holder.querySelector(':scope > .my-sk8-storage-note');
      const row=primaryRow(holder);
      // On a listing, re-use the exact official/current details link already bound
      // by its template. On an event leaf re-use the existing expiry-aware link.
      let official=officialNodes.get(holder)||holder.closest('.event-leaf-article')?.querySelector('[data-event-primary]')||holder.parentElement?.querySelector(':scope > .event-check-link');
      if(official&&!official.hidden&&official.getAttribute('href')){officialNodes.set(holder,official);official.classList.add('nue-compact-go');row.append(official)}
      save.classList.add('nue-compact-save');row.append(save);
      if(other.length||note){const d=summary('Plan more');if(other.length){const list=document.createElement('div');list.className='nue-compact-options';other.forEach(a=>list.append(a));d.append(list)}
        if(note){note.replaceChildren('Saved on this browser · ');const a=document.createElement('a');a.href='/my-sk8/';a.textContent='My SK8';note.append(a);d.append(note)}
        holder.append(d)}
      // Existing listeners retain original action and data semantics because nodes are moved, never cloned.
    })
  };
  const dashboardRows=()=>{
    if(root.dataset.page!=='my-sk8')return;
    document.querySelectorAll('.my-sk8-inline-actions').forEach(holder=>{
      if(holder.querySelector(':scope > .nue-compact-primary'))return;
      const actions=[...holder.children].filter(el=>el.matches('a,button'));
      if(!actions.length)return;
      const primary=actions.find(el=>el.matches('[data-my-sk8-details],[data-my-sk8-open-page]'))||actions.find(el=>el.matches('[data-my-sk8-directions]'));
      const row=primaryRow(holder);
      if(primary){primary.classList.add('nue-compact-go');row.append(primary)}
      const remove=actions.find(el=>el.matches('[data-my-sk8-remove]'));
      if(remove){remove.classList.add('nue-compact-remove');row.append(remove)}
      const others=actions.filter(el=>el!==primary&&el!==remove);
      const nearby=holder.closest('.my-sk8-saved-copy')?.querySelector(':scope > .my-sk8-nearby');
      if(others.length||nearby){const d=summary('Plan more');const list=document.createElement('div');list.className='nue-compact-options';others.forEach(a=>list.append(a));d.append(list);if(nearby)d.append(nearby);holder.append(d)}
    });
    // The existing My SK8 renderer owns all .hidden attributes and content.
    // Only automatically expand the subscriber shelf on resolved recognition,
    // never on every render or when merely locked.
    const reminderSection=document.querySelector('[data-my-sk8-reminders-section]'),reminderHost=reminderSection?.querySelector('[data-my-sk8-reminders]'),reminderFold=reminderSection?.querySelector('.nue-dashboard-fold');
    if(reminderHost&&reminderFold){const due=reminderHost.querySelectorAll('.my-sk8-reminder-alert').length,match=reminderHost.textContent.match(/You have (\d+) reminder/),count=due||Number(match?.[1]||0),label=due?'Reminders · '+due+' due soon':count?'Reminders · '+count+' set':'Reminders';const summary=reminderFold.querySelector('summary');if(summary.textContent!==label)summary.textContent=label;if(due&&!reminderFold.dataset.nueDuePresented){reminderFold.open=true;reminderFold.dataset.nueDuePresented='true'}if(!due)delete reminderFold.dataset.nueDuePresented;}
    const shelf=document.querySelector('[data-subscriber-shelf]');
    if(shelf?.dataset.subscriberState==='unlocked'&&!shelf.dataset.nueRecognitionPresented){const d=shelf.querySelector('details');if(d)d.open=true;shelf.dataset.nueRecognitionPresented='true'}
  };
  let queued=false; const refresh=()=>{queued=false;eventRows();dashboardRows();restoreFocus()};
  const schedule=()=>{if(!queued){queued=true;queueMicrotask(refresh)}};
  new MutationObserver(schedule).observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['data-subscriber-state','hidden']});
  // Recover a focused existing action across dashboard re-renders. No focus stealing on ordinary loading.
  let last=null;
  root.addEventListener('focusin',e=>{const eventHolder=e.target.closest?.('[data-sk8-event-actions]');if(eventHolder){const action=e.target.closest('button,a');if(action){const icon=action.querySelector('.my-sk8-action-icon');const tone=icon&&[...icon.classList].find(c=>c.startsWith('tone-'));const selector=action.matches('.my-sk8-save')?'.my-sk8-save':action.matches('.event-check-link')?'.event-check-link':action.matches('[data-event-primary]')?'[data-event-primary]':tone?'.my-sk8-action:has(.'+tone+')':null;if(selector){last={eventHolder,selector,element:action};return}}last=null;return}const card=e.target.closest?.('[data-saved-id]');if(!card){last=null;return}const sec=card.closest('section');const attr=[...e.target.attributes].find(a=>a.name.startsWith('data-my-sk8-'));if(attr)last={id:card.dataset.savedId,section:sec?.getAttributeNames().find(n=>n.startsWith('data-my-sk8-')||n==='data-weekend-plan-section'||n==='data-shared-shortlist'),attr:attr.name,element:e.target};});
  function restoreFocus(){if(!last||last.element.isConnected||![document.body,document.documentElement].includes(document.activeElement))return;if(last.eventHolder){if(!last.eventHolder.isConnected){last=null;return}const target=last.eventHolder.querySelector(last.selector);if(target){const details=target.closest('details');if(details)details.open=true;target.focus({preventScroll:true})}return}const section=last.section&&document.querySelector('['+last.section+']');if(!section)return;const target=[...section.querySelectorAll('[data-saved-id]')].find(c=>c.dataset.savedId===last.id)?.querySelector('['+last.attr+']');if(target){const details=target.closest('details');if(details)details.open=true;target.focus({preventScroll:true})}else{const fallback=section.querySelector('button:not([disabled]),a[href],summary')||document.querySelector('[data-my-sk8-empty] a');if(fallback&&fallback.getClientRects().length)fallback.focus({preventScroll:true});last=null}}
  refresh();
})();

(() => {
  'use strict';
  const form=document.getElementById('radar-signup');
  const email=document.getElementById('email'), consent=document.getElementById('consent');
  const status=document.getElementById('form-message'), button=document.getElementById('join-button');
  const token=document.getElementById('turnstile-token'), started=document.getElementById('started-at');
  const source=document.getElementById('source'), box=document.getElementById('turnstile-container');
  const guidance=document.getElementById('verification-message'), retry=document.getElementById('verification-retry');
  const openAfter=document.getElementById('open-after');
  const label=button.textContent;
  const production=new Set(['www.sk8scoop.com','sk8scoop.com']).has(location.hostname)&&location.protocol==='https:';
  const turnstileURL='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  let widgetId=null, generation=0, watchdog, checking=false, sending=false, complete=false;

  if(location.protocol==='https:'||location.protocol==='http:') document.querySelectorAll('.guide-link').forEach(a=>a.href='/radar/christmas/guide/');
  function message(text,error=false){status.textContent=text;status.classList.toggle('error',error);}
  function guideCheck(text,{offerRetry=false,error=false}={}){
    guidance.textContent=text;
    guidance.classList.toggle('error',error);
    retry.hidden=!offerRetry;
  }
  function readyButton(){button.disabled=!production||sending||complete||!token.value||widgetId===null;}
  function clearCheck(){
    generation++;
    clearTimeout(watchdog);
    token.value='';
    if(window.turnstile&&widgetId!==null){try{window.turnstile.remove(widgetId)}catch(_){}}
    widgetId=null;
    box.replaceChildren();
    checking=false;
    readyButton();
  }
  function failedCheck(attempt,text){
    if(attempt!==generation||complete)return;
    clearCheck();
    guideCheck(text,{offerRetry:true,error:true});
  }
  function loadTurnstile(){return new Promise((resolve,reject)=>{
    if(window.turnstile&&typeof window.turnstile.render==='function')return resolve(window.turnstile);
    const script=document.createElement('script');
    script.src=turnstileURL;
    script.async=true;
    let timer;
    const fail=()=>{clearTimeout(timer);script.onload=null;script.onerror=null;script.remove();reject(Error('Security check unavailable.'));};
    script.onload=()=>{
      clearTimeout(timer);
      if(window.turnstile&&typeof window.turnstile.render==='function')resolve(window.turnstile);
      else fail();
    };
    script.onerror=fail;
    timer=setTimeout(fail,8000);
    document.head.append(script);
  });}
  async function requestJSON(path,options,deadline){
    const controller=new AbortController();
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;controller.abort();},deadline);
    try{
      const response=await fetch(path,{...options,signal:controller.signal});
      const body=await response.json().catch(error=>{if(timedOut)throw error;return {};});
      return {ok:response.ok,body};
    }catch(error){
      if(!timedOut)throw error;
      const timeout=Error('Request timed out.');
      timeout.name='TimeoutError';
      throw timeout;
    }finally{clearTimeout(timer);}
  }
  async function loadConfig(){
    const {ok,body}=await requestJSON('/api/signup-config',{
      headers:{accept:'application/json'},cache:'no-store'
    },7500);
    if(!ok||typeof body.siteKey!=='string'||!body.siteKey.trim())throw Error('Signup configuration unavailable.');
    return body.siteKey;
  }
  async function initialiseCheck(){
    if(!production||checking||sending||complete)return;
    clearCheck();
    const attempt=generation;
    checking=true;
    started.value=String(Date.now());
    guideCheck('Loading the security check…');
    watchdog=setTimeout(()=>{
      if(attempt!==generation||complete||token.value)return;
      if(checking){
        failedCheck(attempt,'The security check did not load. Try again, or read the guide without subscribing.');
      }else{
        // Do not interrupt a person already working through a visible check.
        guideCheck('If the security box is blank or stuck, retry it below.',{offerRetry:true});
      }
    },10000);
    try{
      // Load configuration and the vendor script in parallel. No visitor fields are sent.
      const [siteKey,turnstile]=await Promise.all([loadConfig(),loadTurnstile()]);
      if(attempt!==generation||complete)return;
      const id=turnstile.render(box,{
        sitekey:siteKey,action:'newsletter_signup',theme:'light',appearance:'always',
        size:form.clientWidth<320?'compact':'flexible','response-field':false,
        callback:value=>{
          if(attempt!==generation||complete)return;
          clearTimeout(watchdog);token.value=value;guideCheck('Security check complete. You can subscribe now.');readyButton();
        },
        'expired-callback':()=>failedCheck(attempt,'The security check expired. Please retry it.'),
        'timeout-callback':()=>failedCheck(attempt,'The security check timed out. Please retry it.'),
        'error-callback':()=>{failedCheck(attempt,'The security check did not finish. Try again, or read the guide without subscribing.');return true;}
      });
      if(attempt!==generation){if(id)try{turnstile.remove(id)}catch(_){}return;}
      if(!id)throw Error('Security check failed to start.');
      widgetId=id;
      checking=false;
      if(!token.value)guideCheck('Complete the security check below, then use the sign-up button.');
      readyButton();
    }catch(_){failedCheck(attempt,'The security check did not load. Try again, or read the guide without subscribing.');}
  }

  source.value=new URLSearchParams(location.search).get('via')==='sk8'?'sk8_invite':'radar_main';
  retry.addEventListener('click',()=>{message('');void initialiseCheck();});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!production||sending||complete)return;
    if(!form.reportValidity())return;
    if(!token.value||widgetId===null){message('Complete the security check before subscribing.',true);return;}
    if(Date.now()-Number(started.value)<1200){message('Please wait a moment, then try again.',true);return;}
    sending=true;readyButton();button.textContent='Joining Radar…';message('');
    try{
      const body=new URLSearchParams(new FormData(form));
      // Existing signed assignment; retained on retry and never written to browser storage.
      const assignment=new URLSearchParams(location.search).get('christmas_assignment');
      if(assignment)body.set('christmas_assignment',assignment);
      const {ok,body:result}=await requestJSON('/api/radar-signup',{method:'POST',credentials:'same-origin',
        headers:{'content-type':'application/x-www-form-urlencoded'},body},18000);
      if(!ok||result.success!==true)throw Error(result.error||'The sign-up did not complete. Please try again.');
      complete=true;clearCheck();guideCheck('');email.value='';consent.checked=false;
      message(result.christmas_group_added===true?'Your guide is ready. We’ll send you a copy by email.':result.already_subscribed===true?'You are already on the Radar list. No changes were made. Your guide is ready.':'Your Radar subscription is confirmed. Your guide is ready.');
      openAfter.hidden=false;openAfter.focus();
    }catch(error){
      message(error?.name==='TimeoutError'?'We couldn’t confirm the sign-up. You can retry or read the guide below.':
        error?.message||'The sign-up did not complete. Please try again.',true);
      clearCheck();
      guideCheck('Retry the security check before submitting again.',{offerRetry:true});
    }finally{sending=false;button.textContent=label;readyButton();}
  });
  // A preview or local file may show the guide but may never POST a live subscription.
  if(!production){guideCheck('Sign-up is disabled in this preview. You can still open the guide below.');return;}
  void initialiseCheck();
})();

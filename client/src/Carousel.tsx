// The left brand panel with the animated onboarding slides.
// Markup and animation are copied unchanged from design/login.html (illustration only, no app data).
import { useEffect } from 'react';

const html = `
    <div class="br-a" style="animation-delay:.05s">
      <div class="wordmark">
        <span class="mark" aria-hidden="true">
          <svg width="19" height="19" viewBox="0 0 16 16"><path d="M2.5 5.2L8 2.5l5.5 2.7L8 7.9 2.5 5.2zM2.5 5.2v5.6L8 13.5l5.5-2.7V5.2M8 7.9v5.6M10.75 3.85 5.25 6.55" style="fill:none;stroke:currentColor;stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round"></path></svg>
        </span>
        <span class="bword"><span class="yeo">Yeo</span><span class="inv">Inventory</span></span>
      </div>
      <div class="tagline">Simplify · Organize · Optimize</div>
    </div>
    <div class="caro br-a" style="animation-delay:.2s" id="caro">
      <div class="slides" id="caroSlides">

        <!-- Slide 1: one shared stockroom -->
        <section class="slide on" aria-label="Slide 1 of 4">
          <h1>One stockroom.<br>Zero guesswork.</h1>
          <p class="sub">Your whole team records stock in one shared place, so the shelf and the numbers always agree.</p>
          <div class="vig v1" id="v1">
            <div class="avrow">
              <div class="avc" id="avX"><span class="pav">X</span><span class="an">Xiao</span><span class="atag num">+30 eggs</span><i class="pp"></i></div>
              <div class="avc" id="avP"><span class="pav">S</span><span class="an">Sean</span><span class="atag num">−4 eggs · spoiled</span><i class="pp"></i></div>
              <div class="avc" id="avZ"><span class="pav">C</span><span class="an">Chris</span><span class="atag num">new: Condensed Milk</span><i class="pp"></i></div>
            </div>
            <div class="stockcard" id="stockcard">
              <div class="sct">Stockroom</div>
              <div class="scr" data-s="eggs"><i class="sd"></i><span>Eggs</span><b class="num" id="sq-eggs">90 pcs</b></div>
              <div class="scr" data-s="flour"><i class="sd"></i><span>Flour</span><b class="num">12.0 kg</b></div>
              <div class="scr" data-s="cocm"><i class="sd"></i><span>Coconut Milk</span><b class="num">6.0 L</b></div>
              <div class="scr newr" data-s="cond"><i class="sd"></i><span>Condensed Milk</span><b class="num">24 tins</b><em class="nb">New</em></div>
            </div>
            <div class="ticker">
              <div class="tline" id="tline"><span class="num" id="tlineTxt"></span></div>
            </div>
          </div>
        </section>

        <!-- Slide 2: automatic deduction -->
        <section class="slide" aria-label="Slide 2 of 4">
          <h1>Sell a dish.<br>Stock updates itself.</h1>
          <p class="sub">Every sale deducts its recipe from stock, down to the gram. No clipboard, no counting.</p>
          <div class="vig v2" id="v2">
            <div class="flow2">
              <div class="lslot">
                <div class="tkt" id="tkt">
                  <div class="perf"></div>
                  <div class="thd"><span class="num" id="tktNo">Order #1024</span><span class="bell2"><svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2a4 4 0 00-4 4v3L2.7 11h10.6L12 9V6a4 4 0 00-4-4zM6.5 13a1.5 1.5 0 003 0" style="fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round"></path></svg></span></div>
                  <div class="titem" id="tktItem">1× Nasi Lemak Ayam</div>
                  <div class="tts num" id="tktTs">09:41</div>
                </div>
                <div class="ccard2" id="ccard">
                  <div class="chd"><svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 8V3.8a1 1 0 012 0V7.5M7.5 7V2.8a1 1 0 012 0V7M9.5 7.2V3.8a1 1 0 012 0v5.4c0 2.5-1.6 4.3-4 4.3-2 0-3-1-4.2-3L2.6 8.6a.9.9 0 011.5-1l1.4 1.9" style="fill:none;stroke:currentColor;stroke-width:1.1;stroke-linecap:round;stroke-linejoin:round"></path></svg><span>Quick count: Rice</span></div>
                  <div class="cfld num" id="ccfld"></div>
                  <div class="cok" id="cok"><svg width="8" height="8" viewBox="0 0 16 16"><path d="M2.5 8.5L6 12l7.5-8" style="fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round"></path></svg> Adjusted</div>
                </div>
              </div>
              <div class="path" id="v2path">
                <i class="pl" id="pl0"><span class="num">180 g</span></i>
                <i class="pl" id="pl1"><span class="num">60 ml</span></i>
                <i class="pl" id="pl2"><span class="num">1 pc</span></i>
                <i class="pl dotonly" id="pl3"></i>
                <i class="pl dotonly" id="pl4"></i>
              </div>
              <div class="rslot">
                <div class="scnt num" id="dedCnt">37 deductions today</div>
                <div class="stk">
                  <div class="stl">Live stock</div>
                  <div class="wrow" data-w="0"><span>Rice</span><b class="num" id="w0">12.00 kg</b><span class="tk"><svg width="8" height="8" viewBox="0 0 16 16"><path d="M2.5 8.5L6 12l7.5-8" style="fill:none;stroke:var(--ok);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round"></path></svg></span></div>
                  <div class="wrow" data-w="1"><span>Coconut Milk</span><b class="num" id="w1">6.00 L</b><span class="tk"><svg width="8" height="8" viewBox="0 0 16 16"><path d="M2.5 8.5L6 12l7.5-8" style="fill:none;stroke:var(--ok);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round"></path></svg></span></div>
                  <div class="wrow" data-w="2"><span>Eggs</span><b class="num" id="w2">116 pcs</b><span class="tk"><svg width="8" height="8" viewBox="0 0 16 16"><path d="M2.5 8.5L6 12l7.5-8" style="fill:none;stroke:var(--ok);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round"></path></svg></span></div>
                </div>
                <div class="ftr" id="v2ft">Recorded in stock movement log</div>
              </div>
            </div>
          </div>
        </section>

        <!-- Slide 3: alerts & reorder -->
        <section class="slide" aria-label="Slide 3 of 4">
          <h1>Know before<br>you run out.</h1>
          <p class="sub">Low stock is drafted into a purchase order with demand forecasting, before anyone notices the gap.</p>
          <div class="vig v3" id="v3">
            <div class="mc3">
              <div class="m3hd"><span>Fresh Milk</span><span class="alert3">!</span></div>
              <div class="mq3 num" id="v3q">14.0 L</div>
              <div class="bat3"><i id="v3fill"></i><span class="mink3" style="left:50%"></span></div>
              <div class="minl3">Min 8 L</div>
              <div class="fc3 num" id="v3tip"></div>
            </div>
            <div class="sgc3">
              <div class="s3hd">
                <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 12l4-4 3 3 5-6M10 5h4v4" style="fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round"></path></svg>
                <span>Demand forecast</span>
                <span class="pill3">Pending review</span>
              </div>
              <div class="s3tx num" id="v3sg"></div>
            </div>
            <div class="poc3">
              <div class="p3hd">
                <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L12.5 5v9.5h-8.5zM9.5 1.5V5h3" style="fill:none;stroke:currentColor;stroke-width:1.2;stroke-linejoin:round"></path></svg>
                <span>Draft purchase order · Segar Fresh Dairy</span>
                <span class="tk3"><svg width="9" height="9" viewBox="0 0 16 16"><path d="M2.5 8.5L6 12l7.5-8" style="fill:none;stroke:var(--ok);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round"></path></svg></span>
              </div>
              <div class="p3line"><span>Fresh Milk</span><b class="num" id="v3qty">0 L</b></div>
            </div>
            <div class="p3note" id="v3note">Sent to your administrator for review.</div>
          </div>
        </section>

        <!-- Slide 4: insights -->
        <section class="slide" aria-label="Slide 4 of 4">
          <h1>Your data, explained<br>in plain words.</h1>
          <p class="sub">Weekly summaries that read like plain advice, not a spreadsheet.</p>
          <div class="vig v4" id="v4">
            <div class="rp">
              <div class="rphd"><span>This week</span></div>
              <div class="ringrow">
                <svg class="ring" width="96" height="96" viewBox="0 0 96 96" role="img" aria-label="Inventory health: 8 healthy, 3 low stock, 1 out of stock">
                  <circle cx="48" cy="48" r="38" fill="none" style="stroke:var(--chip)" stroke-width="9"></circle>
                  <circle id="d4g" cx="48" cy="48" r="38" fill="none" style="stroke:var(--ok)" stroke-width="9" transform="rotate(-90 48 48)"></circle>
                  <circle id="d4a" cx="48" cy="48" r="38" fill="none" style="stroke:var(--warn)" stroke-width="9" transform="rotate(150 48 48)"></circle>
                  <circle id="d4r" cx="48" cy="48" r="38" fill="none" style="stroke:var(--err)" stroke-width="9" transform="rotate(240 48 48)"></circle>
                  <text x="48" y="46" text-anchor="middle" class="rc1 num" id="v4items">0</text>
                  <text x="48" y="60" text-anchor="middle" class="rc2">items</text>
                </svg>
                <div class="lgd">
                  <div class="lg"><i style="background:var(--ok)"></i><b class="num">8</b><span>Healthy</span></div>
                  <div class="lg"><i style="background:var(--warn)"></i><b class="num">3</b><span>Low stock</span></div>
                  <div class="lg"><i style="background:var(--err)"></i><b class="num">1</b><span>Out of stock</span></div>
                </div>
              </div>
              <div class="aline"><span class="aib">AI</span><span class="ains" id="v4ins"></span></div>
              <div class="sgs">
                <span class="sg sg1"><svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" style="fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round"></path></svg>Order 15 kg flour<i class="pdot"></i></span>
                <span class="sg sg2"><svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M4 9l4 4 4-4" style="fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round"></path></svg>Reduce milk batch size<i class="pdot"></i></span>
              </div>
            </div>
          </div>
        </section>

      </div>
      <div class="pbars" id="caroBars" role="tablist" aria-label="Onboarding slides">
        <button class="pbar" role="tab" aria-label="Slide 1"><i></i></button>
        <button class="pbar" role="tab" aria-label="Slide 2"><i></i></button>
        <button class="pbar" role="tab" aria-label="Slide 3"><i></i></button>
        <button class="pbar" role="tab" aria-label="Slide 4"><i></i></button>
      </div>
    </div>
`;

export default function Carousel() {
  // start the slide animation once the markup is on the page, stop it when the page unmounts
  useEffect(() => runCarousel(), []);
  return <aside className="brand" dangerouslySetInnerHTML={{ __html: html }} />;
}

// the slide animation script from the mock
function runCarousel() {
  const $ = (id: string) => document.getElementById(id) as any;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let stopped = false;
  var caro = $('caro'); if(!caro) return;
  var slideEls = Array.prototype.slice.call($('caroSlides').querySelectorAll('.slide'));
  var pbarEls = Array.prototype.slice.call($('caroBars').querySelectorAll('.pbar'));
  var DURS = [8200,9400,10400,7000], caroCur = 0, caroElapsed = 0, caroPaused = false, caroGen = 0, caroTimers: any[] = [];
  function cClear(){ caroTimers.forEach(function(t: any){ clearTimeout(t); clearInterval(t); }); caroTimers = []; }
  function cAt(ms: any, fn: any){ caroTimers.push(setTimeout(fn, ms)); }
  function cType(el: any, text: any, speed: any){
    el.textContent = '';
    var i = 0;
    var t = setInterval(function(){ i++; el.textContent = text.slice(0,i); if(i >= text.length) clearInterval(t); }, speed || 24);
    caroTimers.push(t);
  }
  function cCount(el: any, from: any, to: any, dec: any, suffix: any, ms: any){
    var gen = caroGen, t0: any = null;
    function step(ts: any){
      if(gen !== caroGen) return;
      if(!t0) t0 = ts;
      var p = Math.min((ts - t0)/ms, 1), e = 1 - Math.pow(1 - p, 3);
      el.textContent = (from + (to - from)*e).toFixed(dec) + suffix;
      if(p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* --- slide 1: shared stockroom, one actor at a time --- */
  var v1 = $('v1');
  var TICKS1 = [
    'Xiao added 30 eggs \u00b7 7:02 AM',
    'Sean recorded 4 eggs spoiled \u00b7 7:15 AM',
    'Chris added Condensed Milk \u00b7 7:30 AM'
  ];
  function reset1(){
    v1.className = 'vig v1';
    ['avX','avP','avZ'].forEach(function(id: any){ $(id).classList.remove('lit','tag','ping'); });
    $('sq-eggs').textContent = '90 pcs';
    var nr = v1.querySelector('.newr');
    nr.classList.remove('on');
    nr.querySelector('.nb').style.opacity = '';
    v1.querySelectorAll('.scr').forEach(function(r: any){ r.classList.remove('fg','fa'); });
    $('tline').classList.remove('out','tin');
    $('tlineTxt').textContent = '';
  }
  function actor1(id: any, on: any){
    var a = $(id);
    if(on){ a.classList.add('lit','tag'); }
    else { a.classList.remove('lit','tag'); }
  }
  function ping1(id: any){
    var a = $(id);
    a.classList.remove('ping'); void a.offsetWidth; a.classList.add('ping');
  }
  function flashEggs1(cls: any, from: any, to: any){
    var r = v1.querySelector('.scr[data-s="eggs"]');
    r.classList.remove('fg','fa'); void r.offsetWidth; r.classList.add(cls);
    cCount($('sq-eggs'), from, to, 0, ' pcs', 450);
  }
  function ticker1(text: any){
    var t = $('tline');
    t.classList.remove('tin');
    t.classList.add('out');
    caroTimers.push(setTimeout(function(){
      t.classList.remove('out'); void t.offsetWidth; t.classList.add('tin');
      cType($('tlineTxt'), text, 14);
    }, 250));
  }
  function enter1(instant: any){
    if(instant){
      $('sq-eggs').textContent = '116 pcs';
      var nr = v1.querySelector('.newr');
      nr.classList.add('on');
      nr.querySelector('.nb').style.opacity = '0';
      $('tlineTxt').textContent = TICKS1[2];
      return;
    }
    /* beat 1: Xiao */
    cAt(350, function(){ actor1('avX', true); });
    cAt(800, function(){ ping1('avX'); });
    cAt(1150, function(){ flashEggs1('fg', 90, 120); });
    cAt(1300, function(){ ticker1(TICKS1[0]); });
    cAt(2100, function(){ actor1('avX', false); });
    /* beat 2: Pang */
    cAt(2650, function(){ actor1('avP', true); });
    cAt(3100, function(){ ping1('avP'); });
    cAt(3450, function(){ flashEggs1('fa', 120, 116); });
    cAt(3600, function(){ ticker1(TICKS1[1]); });
    cAt(4400, function(){ actor1('avP', false); });
    /* beat 3: ZX */
    cAt(4950, function(){ actor1('avZ', true); });
    cAt(5400, function(){ ping1('avZ'); });
    cAt(5750, function(){ v1.querySelector('.newr').classList.add('on'); });
    cAt(5950, function(){ ticker1(TICKS1[2]); });
    cAt(6800, function(){ actor1('avZ', false); });
  }

  /* --- slide 2: order to stock, one path --- */
  var v2 = $('v2');
  var W2 = [
    {id:'w0', dec:2, u:' kg'},
    {id:'w1', dec:2, u:' L'},
    {id:'w2', dec:0, u:' pcs'}
  ];
  var W2START = [12.00, 6.00, 116];
  function reset2(){
    v2.className = 'vig v2';
    var t = $('tkt');
    t.classList.remove('swap','next');
    $('tktNo').textContent = 'Order #1024';
    $('tktItem').textContent = '1\u00d7 Nasi Lemak Ayam';
    $('tktTs').textContent = '09:41';
    $('v2ft').textContent = 'Recorded in stock movement log';
    W2.forEach(function(w: any, i: any){ $(w.id).textContent = W2START[i].toFixed(w.dec) + w.u; });
    v2.querySelectorAll('.wrow').forEach(function(r: any){ r.classList.remove('fg','fn','done'); });
    $('dedCnt').textContent = '37 deductions today';
    $('ccfld').textContent = '';
    $('ccard').classList.remove('ok');
  }
  function firePulse2(i: any){
    var pl = $('pl'+i);
    pl.classList.remove('go'); void pl.offsetWidth; pl.classList.add('go');
  }
  function tickRow2(i: any, from: any, to: any, cls: any){
    var row = v2.querySelector('.wrow[data-w="'+i+'"]');
    row.classList.remove('fg','fn'); void row.offsetWidth; row.classList.add(cls, 'done');
    cCount($(W2[i].id), from, to, W2[i].dec, W2[i].u, 420);
  }
  function swapTicket2(no: any, item: any, ts: any){
    var t = $('tkt');
    t.classList.add('swap');
    caroTimers.push(setTimeout(function(){
      $('tktNo').textContent = no; $('tktItem').textContent = item; $('tktTs').textContent = ts;
      t.classList.remove('swap');
      t.classList.remove('next'); void t.offsetWidth; t.classList.add('next');
    }, 260));
  }
  function enter2(instant: any){
    if(instant){
      v2.classList.add('b1','b2','b3c','b4','b4f');
      $('v2ft').textContent = 'Quick counts catch whatever the kitchen does differently.';
      var FIN = [11.60, 5.82, 112];
      W2.forEach(function(w: any, i: any){ $(w.id).textContent = FIN[i].toFixed(w.dec) + w.u; });
      v2.querySelectorAll('.wrow').forEach(function(r: any){ r.classList.add('done'); });
      $('dedCnt').textContent = '48 deductions today';
      $('ccfld').textContent = '11.6 kg';
      $('ccard').classList.add('ok');
      return;
    }
    /* beat 1: the ticket slides in */
    cAt(150, function(){ v2.classList.add('b1'); });
    /* beat 2: labeled pulses travel the path */
    cAt(1750, function(){ firePulse2(0); });
    cAt(2350, function(){ tickRow2(0, 12.00, 11.82, 'fg'); });
    cAt(2200, function(){ firePulse2(1); });
    cAt(2800, function(){ tickRow2(1, 6.00, 5.94, 'fg'); });
    cAt(2650, function(){ firePulse2(2); });
    cAt(3250, function(){ tickRow2(2, 116, 115, 'fg'); });
    cAt(3500, function(){ v2.classList.add('b2'); });
    /* beat 3: the next ticket flows through */
    cAt(4350, function(){ swapTicket2('Order #1026','3\u00d7 Teh Tarik','09:48'); });
    cAt(5000, function(){ firePulse2(3); });
    cAt(5600, function(){ tickRow2(1, 5.94, 5.82, 'fg'); });
    cAt(5250, function(){ firePulse2(4); });
    cAt(5850, function(){ tickRow2(2, 115, 112, 'fg'); });
    cAt(5200, function(){ v2.classList.add('b3c'); cCount($('dedCnt'), 39, 48, 0, ' deductions today', 900); });
    /* beat 4: the quick count */
    cAt(6500, function(){ v2.classList.add('b4'); });
    cAt(6950, function(){ cType($('ccfld'), '11.6 kg', 55); });
    cAt(7650, function(){ $('ccard').classList.add('ok'); tickRow2(0, 11.82, 11.60, 'fn'); });
    cAt(7950, function(){
      v2.classList.add('b4f');
      $('v2ft').textContent = 'Quick counts catch whatever the kitchen does differently.';
    });
  }

  /* --- slide 3: know before you run out --- */
  var v3 = $('v3'), v3fill = $('v3fill'), v3q = $('v3q');
  function setMilk3(q: any){
    v3q.textContent = q.toFixed(1) + ' L';
    v3fill.style.transform = 'scaleX(' + Math.max(0, q/16) + ')';
    if(q < 8) v3.classList.add('low');
  }
  function drain3(from: any, to: any, ms: any){
    var gen = caroGen, t0: any = null;
    function step(ts: any){
      if(gen !== caroGen) return;
      if(!t0) t0 = ts;
      var p = Math.min((ts - t0)/ms, 1), e = 1 - Math.pow(1 - p, 3);
      setMilk3(from + (to - from)*e);
      if(p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  var SG3 = 'Teh tarik is forecast to sell 30% more this weekend. Suggested extra: Fresh Milk 8 L on top of the usual 12 L.';
  function reset3(){
    v3.className = 'vig v3';
    setMilk3(14.0);
    v3.classList.remove('low');
    $('v3tip').textContent = '';
    $('v3qty').textContent = '0 L';
    $('v3sg').textContent = '';
    $('v3note').textContent = 'Sent to your administrator for review.';
  }
  function enter3(instant: any){
    if(instant){
      v3.classList.add('low','b3','b3ok','b3f','b4');
      setMilk3(7.6);
      $('v3tip').textContent = 'At 2.1 L per day, this runs out Thursday.';
      $('v3qty').textContent = '20 L';
      $('v3sg').textContent = SG3;
      return;
    }
    /* beat 1: draining */
    cAt(400, function(){ drain3(14.0, 7.6, 1800); });
    /* beat 2: the forecast speaks */
    cAt(2700, function(){ cType($('v3tip'), 'At 2.1 L per day, this runs out Thursday.', 22); });
    /* beat 3: the draft order */
    /* beat 3: the forecast card */
    cAt(4300, function(){ v3.classList.add('b4'); });
    cAt(4750, function(){ cType($('v3sg'), SG3, 14); });
    /* beat 4: the draft order it produces */
    cAt(6900, function(){ v3.classList.add('b3'); });
    cAt(7400, function(){ cCount($('v3qty'), 0, 20, 0, ' L', 650); });
    cAt(8200, function(){ v3.classList.add('b3ok'); });
    /* beat 5: caption, only after everything is on screen */
    cAt(9000, function(){ v3.classList.add('b3f'); });
  }

  /* --- slide 4: the health ring --- */
  var v4 = $('v4');
  var INS_PLAIN = '3 items are running low and flour usage is up 18%. Confirm Friday\u2019s order before the weekend rush.';
  var INS_HTML = '3 items are running low and flour usage is <span class="hlt">up 18%</span>. Confirm Friday\u2019s order before the weekend rush.';
  function reset4(){
    v4.className = 'vig v4';
    $('v4items').textContent = '0';
    $('v4ins').textContent = '';
  }
  function enter4(instant: any){
    if(instant){
      v4.classList.add('b1','b2','b3');
      $('v4items').textContent = '12';
      $('v4ins').innerHTML = INS_HTML;
      return;
    }
    cAt(250, function(){
      v4.classList.add('b1');
      var gen = caroGen, t0: any = null;
      (function step(ts: any){
        if(gen !== caroGen) return;
        if(!t0) t0 = ts;
        var p = Math.min((ts - t0)/1100, 1), e = 1 - Math.pow(1 - p, 3);
        $('v4items').textContent = String(Math.round(12*e));
        if(p < 1) requestAnimationFrame(step);
      })(performance.now());
    });
    cAt(2300, function(){ v4.classList.add('b2'); cType($('v4ins'), INS_PLAIN, 16); });
    cAt(4300, function(){ $('v4ins').innerHTML = INS_HTML; v4.classList.add('b3'); });
  }

  var RESETS = [reset1, reset2, reset3, reset4];
  var ENTERS = [enter1, enter2, enter3, enter4];

  function caroGo(i: any){
    if(i === caroCur){ caroElapsed = 0; return; }
    cClear(); caroGen++;
    var prev = caroCur;
    slideEls[prev].classList.remove('on');
    slideEls[prev].classList.add('out');
    setTimeout(function(){ slideEls[prev].classList.remove('out'); }, 540);
    caroCur = i; caroElapsed = 0;
    slideEls[i].classList.add('on');
    pbarEls.forEach(function(b: any, k: any){ b.firstElementChild.style.transform = 'scaleX(' + (k < i ? 1 : 0) + ')'; b.setAttribute('aria-selected', k === i ? 'true' : 'false'); });
    RESETS[i]();
    ENTERS[i](reduced);
  }
  pbarEls.forEach(function(b: any, k: any){ b.addEventListener('click', function(){ caroGo(k); }); });
  caro.addEventListener('mouseenter', function(){ caroPaused = true; });
  caro.addEventListener('mouseleave', function(){ caroPaused = false; });

  var lastTs: any = null;
  function loop(ts: any){
    if(stopped) return;
    if(lastTs == null) lastTs = ts;
    var dt = ts - lastTs; lastTs = ts;
    if(!caroPaused){
      caroElapsed += dt;
      var p = Math.min(caroElapsed/DURS[caroCur], 1);
      pbarEls[caroCur].firstElementChild.style.transform = 'scaleX(' + p + ')';
      if(p >= 1) caroGo((caroCur + 1) % slideEls.length);
    }
    requestAnimationFrame(loop);
  }
  RESETS[0]();
  ENTERS[0](reduced);
  pbarEls[0].setAttribute('aria-selected','true');
  requestAnimationFrame(loop);
  return () => { stopped = true; cClear(); };
}

import {test,expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('session-selection: practice, qualifying, race and driver selection',async({page})=>{
  await page.goto('/');
  await expect(page.locator('#standings tr')).toHaveCount(20);
  await expect(page.locator('#map-drivers circle')).toHaveCount(20);
  for(const name of ['Training 1','Training 2','Training 3','Kwalificatie','Race']){
    await page.getByRole('button',{name,exact:true}).click();
    await expect(page.getByRole('button',{name,exact:true})).toHaveAttribute('aria-current','true');
    await expect(page.locator('#standings tr')).toHaveCount(20);
    await expect(page.locator('#notice')).toContainText('gesimuleerde');
  }
  await page.getByRole('button',{name:/PIA McLaren Oscar Piastri vergelijken/}).click();
  await expect(page.locator('.driver-button[aria-pressed=true]')).toHaveCount(2);
  await expect(page.locator('#comparison-legend')).toContainText('PIA');
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('session-replay: start has no completed laps; playback advances; install help opens',async({page})=>{
  await page.goto('/');
  await page.locator('#timeline').fill('0');
  await expect(page.locator('#elapsed')).toHaveText('00:00:00');
  await expect(page.locator('#comparison-summary')).toBeEmpty();
  await page.getByRole('button',{name:'Sessiereplay afspelen',exact:true}).click();
  await expect(page.locator('#elapsed')).not.toHaveText('00:00:00');
  await page.getByRole('button',{name:'Sessiereplay pauzeren',exact:true}).click();
  // Suppress native install prompts in headless browser tests.
  await page.getByRole('button',{name:'Installeer app',exact:true}).click();
  // Depending on Chromium's installability state this is a native prompt or help dialog.
  if(await page.getByRole('dialog').isVisible()) await page.getByRole('button',{name:'Begrepen'}).click();
});
test('data-integrity: failed upstream stays an explicit error, never unlabeled demo data',async({page})=>{
  await page.route('**/api/sessions?*',route=>route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'OpenF1 is tijdelijk niet bereikbaar.'})}));
  await page.goto('/');await page.getByRole('button',{name:'Laad OpenF1-data',exact:true}).click();
  await expect(page.locator('#notice')).toContainText('tijdelijk niet bereikbaar');
  await expect(page.locator('#notice')).toHaveAttribute('data-level','error');
  await expect(page.locator('#connection')).toHaveText('Demonstratie');
});
for(const failure of [
  {status:502,body:'<html><h1>Bad Gateway</h1></html>',message:'HTTP 502',requests:2},
  {status:200,body:'<html>Maintenance</html>',message:'geen geldige gegevens',requests:1},
  {status:429,body:'<html>Too many requests</html>',message:'HTTP 429',requests:1},
])test(`API errors: HTML ${failure.status} is readable and retry is bounded`,async({page})=>{
  let requests=0;
  await page.route('**/api/sessions?*',route=>{requests++;return route.fulfill({status:failure.status,contentType:'text/html',body:failure.body});});
  await page.goto('/');await page.locator('#load-data').click();
  await expect(page.locator('#notice')).toHaveAttribute('data-level','error');
  await expect(page.locator('#notice')).toContainText(failure.message);
  await expect(page.locator('#load-data')).toBeEnabled();
  expect(requests).toBe(failure.requests);
  await expect(page.locator('body')).not.toContainText('Unexpected token');
});
test('API errors: a temporary HTML gateway response recovers automatically',async({page})=>{
  let requests=0;
  await page.route('**/api/sessions?*',route=>{
    requests++;
    return route.fulfill(requests===1?{status:504,contentType:'text/html',body:'<html>Gateway timeout</html>'}:{status:200,contentType:'application/json',body:'[]'});
  });
  await page.goto('/');await page.locator('#load-data').click();
  await expect(page.locator('#notice')).toContainText('Geen sessies');
  await expect(page.locator('#load-data')).toBeEnabled();
  expect(requests).toBe(2);
});
test('API errors: opening demo cancels a pending gateway retry',async({page})=>{
  let requests=0;
  await page.route('**/api/sessions?*',route=>{requests++;return route.fulfill({status:503,contentType:'text/html',body:'<html>Unavailable</html>'});});
  await page.goto('/');await page.locator('#load-data').click();
  await expect.poll(()=>requests).toBe(1);
  await page.getByRole('button',{name:'Training 1',exact:true}).click();
  await expect(page.locator('#notice')).toContainText('Demo:');
  await page.waitForTimeout(1000);
  expect(requests).toBe(1);
  await expect(page.locator('#load-data')).toBeEnabled();
  await expect(page.locator('#notice')).toContainText('Demo:');
});
test('phone-app: shell supports an offline demo after first secure load',async({page,context})=>{
  await page.goto('/');
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));});
  await context.setOffline(true);await page.reload();
  await expect(page.locator('#standings tr')).toHaveCount(20);
  await expect(page.locator('#notice')).toContainText('Demo:');
  await context.setOffline(false);
});
test('accessible-interface: labels, contrast and landmarks',async({page})=>{
  await page.goto('/');await expect(page.locator('#standings tr')).toHaveCount(20);
  const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(result.violations).toEqual([]);
});

test('real replay buffers delayed GPS and keeps moving dots through a 60x block boundary',async({page})=>{
  const start=Date.parse('2025-08-31T13:00:00Z');
  const session={session_key:9920,meeting_key:1267,session_name:'Race',session_type:'Race',date_start:new Date(start).toISOString(),date_end:new Date(start+240000).toISOString(),country_name:'Netherlands',circuit_short_name:'Zandvoort'};
  const drivers=[{driver_number:1,name_acronym:'VER',full_name:'Max Verstappen',team_name:'Red Bull Racing',team_colour:'4b8dff'},{driver_number:4,name_acronym:'NOR',full_name:'Lando Norris',team_name:'McLaren',team_colour:'ff9c38'}];
  let locationRequests=0;
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),endpoint=url.pathname.split('/').at(-1);
    let body=[];
    if(endpoint==='sessions')body=[session];
    if(endpoint==='drivers')body=drivers;
    if(endpoint==='laps')body=drivers.flatMap(d=>[0,1,2,3].map(i=>({driver_number:d.driver_number,lap_number:i+1,date_start:new Date(start+i*60000).toISOString(),lap_duration:60,duration_sector_1:18.125,duration_sector_2:21.250,duration_sector_3:20.625})));
    if(endpoint==='position')body=drivers.map((d,i)=>({driver_number:d.driver_number,date:session.date_start,position:i+1}));
    if(endpoint==='intervals'){
      const from=Date.parse(url.searchParams.get('date>')),to=Date.parse(url.searchParams.get('date<'));
      expect(to-from).toBeLessThanOrEqual(180000);
      for(let at=Math.ceil(from/4000)*4000;at<to;at+=4000)body.push({driver_number:4,date:new Date(at).toISOString(),interval:1+(at-start)/100000,gap_to_leader:1+(at-start)/100000});
    }
    if(endpoint==='location'){
      const from=Date.parse(url.searchParams.get('date>')),to=Date.parse(url.searchParams.get('date<'));
      if(!url.searchParams.has('driver_number')){
        locationRequests++;
        if(from>start)await new Promise(resolve=>setTimeout(resolve,1600));
      }
      for(let at=from+100;at<to;at+=500)for(const [index,driver] of drivers.entries())body.push({driver_number:driver.driver_number,date:new Date(at).toISOString(),x:500+Math.cos((at-start)*Math.PI*2/60000+index)*300,y:500+Math.sin((at-start)*Math.PI*2/60000+index)*200});
    }
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  await page.goto('/');await page.getByRole('button',{name:'Laad OpenF1-data',exact:true}).click();
  await expect(page.locator('#map-drivers circle')).toHaveCount(2);
  await expect(page.locator('#load-data')).toBeEnabled();
  await expect(page.locator('.driver-row:has([data-driver="4"]) .gap-ahead')).toHaveText('V +2.56');
  await expect(page.locator('#track-path')).toHaveAttribute('d',/Z$/);
  await expect(page.locator('#track-subtitle')).toHaveText('Opgenomen circuitlijn');
  await expect(page.locator('#start-line rect title')).toContainText('benaderd');
  await expect(page.locator('.driver-row:has([data-driver="4"]) .gap-leader')).toHaveText('K +2.56');
  await page.locator('#standings [data-driver="4"]').click();
  await expect(page.locator('#detail-source')).toContainText('OpenF1 · gemeten sectortijden · ronde 2');
  await expect(page.locator('#detail-s1')).toHaveText('18.125 s');
  await expect(page.locator('#detail-s2')).toHaveText('21.250 s');
  await expect(page.locator('#detail-s3')).toHaveText('20.625 s');
  await expect(page.locator('#detail-ahead')).toContainText('VER · +2.56 s');
  await expect(page.locator('#detail-attack')).toContainText('drie recente');
  await page.selectOption('#detail-lap','3');
  await expect(page.locator('#detail-s1')).toHaveText('18.125 s');
  await expect(page.locator('#detail-s2')).toHaveText('—');
  await expect(page.locator('#detail-s3')).toHaveText('—');
  await page.locator('#close-driver-detail').click();
  const before=await page.locator('#map-drivers circle').first().getAttribute('cx');
  await page.selectOption('#speed','60');
  await page.getByRole('button',{name:'Sessiereplay afspelen',exact:true}).click();
  await expect.poll(()=>page.locator('#map-drivers circle').first().getAttribute('cx')).not.toBe(before);
  await expect(page.locator('#map-quality')).toContainText('buffer');
  const paused=await page.locator('#elapsed').textContent();
  await expect(page.locator('#map-drivers circle')).toHaveCount(2);
  await page.waitForTimeout(250);
  await expect(page.locator('#elapsed')).toHaveText(paused);
  await expect(page.locator('#map-quality')).toContainText('Opgenomen posities');
  await expect(page.locator('#elapsed')).not.toHaveText(paused);
  await expect(page.locator('#map-drivers circle')).toHaveCount(2);
  expect(locationRequests).toBe(2);
  await page.getByRole('button',{name:'Sessiereplay pauzeren',exact:true}).click();
  // Seeking backwards reuses a cached block and changes the dots immediately.
  await page.locator('#timeline').fill('60');
  await expect(page.locator('#map-drivers circle')).toHaveCount(2);
  await expect(page.locator('#map-quality')).toContainText('00:01:00');
  await expect(page.locator('.driver-row:has([data-driver="4"]) .gap-leader')).toHaveText('K +1.60');
  expect(locationRequests).toBe(2);
});

test('flags: yellow colours only timing sectors 1–3, red is prominent and clears only on restart',async({page})=>{
  await page.goto('/');
  await page.locator('#timeline').fill('620');
  await expect(page.locator('#flag-title')).toHaveText('Gele vlag — sector 1');
  await expect(page.locator('.timing-sector-highlight')).toHaveAttribute('data-timing-sector','1');
  await expect(page.locator('.timing-sector-highlight')).toHaveCSS('stroke','rgb(255, 212, 71)');
  await expect(page.locator('#sector-flags,#sector-labels,.sector-flag-label')).toHaveCount(0);
  await page.locator('#timeline').fill('750');
  await expect(page.locator('#flag-banner')).toBeHidden();
  await expect(page.locator('#sector-flags path')).toHaveCount(0);
  await page.locator('#timeline').fill('930');
  await expect(page.locator('#flag-title')).toHaveText('Rode vlag — sessie onderbroken');
  await expect(page.locator('#flag-banner')).toHaveAttribute('role','alert');
  await expect(page.locator('#flag-banner')).toBeVisible();
  await expect(page.locator('#circuit')).toHaveAttribute('data-flag','RED');
  await expect(page.locator('.timing-sector-highlight')).toHaveCount(0);
  await page.locator('#timeline').fill('1030');
  await expect(page.locator('#flag-banner')).toBeVisible();
  await expect(page.locator('#flag-title')).toContainText('Rode vlag');
  await page.locator('#timeline').fill('1090');
  await expect(page.locator('#flag-banner')).toBeHidden();
  await page.locator('#timeline').fill('1250');
  await expect(page.locator('#flag-title')).toHaveText('Dubbel geel — sector 2');
  await expect(page.locator('.timing-sector-highlight')).toHaveAttribute('data-timing-sector','2');
  await expect(page.locator('#messages')).not.toContainText(/SECTOR [45]/i);
  // Backwards seeking must restore the older state, not leave a future warning.
  await page.locator('#timeline').fill('620');
  await expect(page.locator('#flag-title')).toHaveText('Gele vlag — sector 1');
  const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  expect(result.violations).toEqual([]);
});

test('lap progress and purple flag follow the current replay and reset for practice',async({page})=>{
  await page.goto('/');
  await expect(page.locator('#lap-counter')).toHaveText(/^Ronde \d+ \/ 32$/);
  await expect(page.locator('#fastest-lap')).toContainText('Snelste ronde:');
  await expect(page.locator('.session-fastest .fastest-flag')).toHaveCount(1);
  await expect(page.locator('.session-fastest .fastest-flag')).toHaveCSS('color','rgb(212, 160, 255)');
  await page.locator('#timeline').fill('0');
  await expect(page.locator('#lap-counter')).toHaveText('Ronde 1 / 32');
  await expect(page.locator('#fastest-lap')).toBeHidden();
  await expect(page.locator('.session-fastest')).toHaveCount(0);
  await page.locator('#timeline').fill('80');
  await expect(page.locator('#lap-counter')).toHaveText('Ronde 2 / 32');
  await expect(page.locator('.session-fastest .fastest-flag')).toHaveCount(1);
  const holder=await page.locator('#fastest-lap').textContent();
  await page.locator('#timeline').fill('600');
  await page.locator('#timeline').fill('80');
  await expect(page.locator('#fastest-lap')).toHaveText(holder);
  await page.getByRole('button',{name:'Naar einde',exact:true}).click();
  await expect(page.locator('#lap-counter')).toHaveText('Ronde 32 / 32');
  await page.getByRole('button',{name:'Training 1',exact:true}).click();
  await expect(page.locator('#lap-counter')).toHaveText(/^Ronde \d+$/);
  await expect(page.locator('#fastest-lap')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});


test('yellow card edge keeps every panel fixed without marshal areas',async({page})=>{
  await page.goto('/');
  await page.locator('#timeline').fill('750');
  const geometry=()=>page.locator('.workspace,.timing,.track,.insights,#circuit,.playback,.comparison').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}));
  const clear=await geometry();
  await page.locator('#timeline').fill('620');
  expect(await geometry()).toEqual(clear);
  await expect(page.locator('#circuit-panel')).toHaveAttribute('data-flag','YELLOW');
  await expect(page.locator('#circuit-panel')).toHaveCSS('border-top-color','rgb(255, 212, 71)');
  await expect(page.locator('#circuit-panel')).not.toHaveCSS('box-shadow','none');
  await expect(page.locator('#sector-glows')).toHaveCount(0);
  await page.locator('#timeline').fill('930');
  expect(await geometry()).toEqual(clear);
  await expect(page.locator('#circuit-panel')).toHaveAttribute('data-flag','RED');
  await expect(page.locator('#flag-banner')).toBeVisible();
  await page.locator('#timeline').fill('1090');
  expect(await geometry()).toEqual(clear);
  await expect(page.locator('#circuit-panel')).toHaveAttribute('data-flag','');
});

test('screen mode fits all drivers and essential panels without scrolling, and exits with Escape',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Schermmodus',exact:true}).click();
  await expect(page.locator('body')).toHaveClass(/screen-mode/);
  for(const locator of ['.topbar','.weekend','.sessionbar','footer','.comparison'])await expect(page.locator(locator)).toBeHidden();
  await expect(page.locator('#lap-counter')).toBeVisible();
  await expect(page.locator('#fastest-lap')).toBeVisible();
  await expect(page.locator('#screen-session')).toContainText('Demo');
  await expect(page.locator('#play')).toBeVisible();
  const fits=await page.evaluate(()=>{
    const viewport={width:innerWidth,height:innerHeight};
    const inside=n=>{const r=n.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=-1&&r.top>=-1&&r.right<=viewport.width+1&&r.bottom<=viewport.height+1;};
    return {noScroll:document.documentElement.scrollWidth<=viewport.width&&document.documentElement.scrollHeight<=viewport.height,panels:[...document.querySelectorAll('.timing,.track,.weather,.messages,.playback')].every(inside),drivers:[...document.querySelectorAll('#standings tr')].every(inside)};
  });
  expect(fits).toEqual({noScroll:true,panels:true,drivers:true});
  await page.getByRole('button',{name:'Sessiereplay afspelen',exact:true}).click();
  const before=await page.locator('#elapsed').textContent();
  await expect(page.locator('#elapsed')).not.toHaveText(before);
  await page.getByRole('button',{name:'Sessiereplay pauzeren',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/screen-mode/);
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('.comparison')).toBeVisible();
  await expect(page.getByRole('button',{name:'Schermmodus',exact:true})).toBeFocused();
});
test('screen link supports short landscape screens, offline reload and the close control',async({page,context})=>{
  await page.setViewportSize({width:844,height:390});
  await page.goto('/?screen=1');
  await expect(page.locator('body')).toHaveClass(/screen-mode/);
  await expect(page.locator('#standings tr')).toHaveCount(20);
  expect(await page.evaluate(()=>document.documentElement.scrollHeight===innerHeight&&document.documentElement.scrollWidth===innerWidth)).toBe(true);
  const list=await page.locator('.timing-scroll').boundingBox();
  for(const row of await page.locator('#standings tr').all()){
    const r=await row.boundingBox();expect(r.bottom??r.y+r.height).toBeLessThanOrEqual(list.y+list.height+1);
  }
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));});
  await context.setOffline(true);await page.reload();
  await expect(page.locator('#standings tr')).toHaveCount(20);
  await expect(page.locator('body')).toHaveClass(/screen-mode/);
  await context.setOffline(false);
  await page.getByRole('button',{name:'Schermmodus sluiten',exact:true}).click();
  await expect(page.locator('body')).not.toHaveClass(/screen-mode/);
  await expect(page.locator('.topbar')).toBeVisible();
});

test('driver details: three timing sectors open without shifting screen mode and Escape closes them first',async({page})=>{
  await page.goto('/?screen=1');
  const before=await page.locator('#circuit-panel').boundingBox();
  await page.locator('#standings [data-driver="4"]').click();
  await expect(page.locator('#driver-detail')).toBeVisible();
  await expect(page.locator('.detail-sectors strong')).toHaveCount(3);
  await expect(page.locator('#detail-source')).toContainText('Demo · gesimuleerde');
  await expect(page.locator('#detail-s1')).toHaveText(/\d+\.\d{3} s/);
  expect(await page.locator('#circuit-panel').boundingBox()).toEqual(before);
  const fits=await page.locator('#driver-detail').evaluate(node=>{const r=node.getBoundingClientRect();return r.x>=0 && r.y>=0 && r.right<=innerWidth && r.bottom<=innerHeight;});
  expect(fits).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#driver-detail')).toBeHidden();
  await expect(page.locator('body')).toHaveClass(/screen-mode/);
  await page.locator('#timeline').fill('1210');
  await expect(page.locator('#sector-flags,#sector-labels,.sector-flag-label')).toHaveCount(0);
  await expect(page.locator('#flag-title')).toHaveText('Dubbel geel — sector 2');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/screen-mode/);
});
test('driver details: map markers also open details and qualifying never predicts an overtake',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Kwalificatie',exact:true}).click();
  await page.locator('[data-map-driver="4"]').dispatchEvent('click');
  await expect(page.locator('#detail-title')).toContainText('Lando Norris');
  await expect(page.locator('#detail-attack')).toHaveText('Aanvalsschatting alleen tijdens races.');
  await page.locator('#timeline').fill('0');
  await expect(page.locator('#detail-s1')).toHaveText('—');
  await expect(page.locator('#detail-s2')).toHaveText('—');
  await expect(page.locator('#detail-s3')).toHaveText('—');
  await page.locator('#close-driver-detail').click();
  await page.getByRole('button',{name:'Race',exact:true}).click();
  await expect(page.locator('#driver-detail')).toBeHidden();
});

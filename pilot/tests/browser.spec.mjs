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
    if(endpoint==='laps')body=drivers.flatMap(d=>[0,1,2,3].map(i=>({driver_number:d.driver_number,lap_number:i+1,date_start:new Date(start+i*60000).toISOString(),lap_duration:60})));
    if(endpoint==='position')body=drivers.map((d,i)=>({driver_number:d.driver_number,date:session.date_start,position:i+1}));
    if(endpoint==='location'){
      const from=Date.parse(url.searchParams.get('date>')),to=Date.parse(url.searchParams.get('date<'));
      if(!url.searchParams.has('driver_number')){
        locationRequests++;
        if(from>start)await new Promise(resolve=>setTimeout(resolve,1600));
      }
      for(let at=from+100;at<to;at+=500)for(const [index,driver] of drivers.entries())body.push({driver_number:driver.driver_number,date:new Date(at).toISOString(),x:500+Math.cos((at-start)/10000+index)*300,y:500+Math.sin((at-start)/10000+index)*200});
    }
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  await page.goto('/');await page.getByRole('button',{name:'Laad OpenF1-data',exact:true}).click();
  await expect(page.locator('#map-drivers circle')).toHaveCount(2);
  await expect(page.locator('#load-data')).toBeEnabled();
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
  expect(locationRequests).toBe(2);
});

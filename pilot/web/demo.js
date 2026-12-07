// Deterministic synthetic demonstration, explicitly labelled throughout the UI.
const roster = [
  [1,'VER','Max','Verstappen','Red Bull Racing','4b8dff'],[4,'NOR','Lando','Norris','McLaren','ff9c38'],
  [81,'PIA','Oscar','Piastri','McLaren','ff9c38'],[16,'LEC','Charles','Leclerc','Ferrari','f45462'],
  [63,'RUS','George','Russell','Mercedes','4ed6c4'],[44,'HAM','Lewis','Hamilton','Ferrari','f45462'],
  [14,'ALO','Fernando','Alonso','Aston Martin','58b9a2'],[23,'ALB','Alexander','Albon','Williams','6ea0ff'],
  [12,'ANT','Kimi','Antonelli','Mercedes','4ed6c4'],[55,'SAI','Carlos','Sainz','Williams','6ea0ff'],
  [10,'GAS','Pierre','Gasly','Alpine','ee91ca'],[30,'LAW','Liam','Lawson','Racing Bulls','a9b8ee'],
  [87,'BEA','Oliver','Bearman','Haas','d5dce5'],[31,'OCO','Esteban','Ocon','Haas','d5dce5'],
  [22,'TSU','Yuki','Tsunoda','Red Bull Racing','4b8dff'],[27,'HUL','Nico','Hülkenberg','Kick Sauber','9be16e'],
  [6,'HAD','Isack','Hadjar','Racing Bulls','a9b8ee'],[18,'STR','Lance','Stroll','Aston Martin','58b9a2'],
  [5,'BOR','Gabriel','Bortoleto','Kick Sauber','9be16e'],[43,'COL','Franco','Colapinto','Alpine','ee91ca'],
];
// Schematic Zandvoort-inspired demonstration path; never used for real sessions.
export const demoTrack = [[195,440],[245,375],[265,290],[300,240],[330,225],[360,235],[390,280],[430,280],[455,240],[430,195],[455,155],[525,140],[590,170],[650,155],[685,100],[750,100],[785,155],[755,220],[700,245],[700,295],[760,315],[810,300],[840,325],[815,365],[755,375],[700,360],[625,360],[545,385],[460,400],[390,415],[330,455],[295,490],[250,495],[205,475],[195,440]];
export const demoSessions = ['Practice 1','Practice 2','Practice 3','Qualifying','Race'].map((name,i) => ({session_key: `demo-${i}`, session_name:name, session_type:name === 'Race' ? 'Race' : name === 'Qualifying' ? 'Qualifying' : 'Practice', circuit_short_name:'Zandvoort', country_name:'Netherlands', location:'Zandvoort', meeting_key:'demo', date_start:`2025-08-${29 + Math.floor(i/2)}T13:00:00+00:00`, date_end:`2025-08-${29 + Math.floor(i/2)}T15:00:00+00:00`}));
export function demoData(session) {
  const start = Date.parse(session.date_start), laps=[], position=[], stints=[], intervals=[];
  const drivers=roster.map(([driver_number,name_acronym,first_name,last_name,team_name,team_colour]) => ({driver_number,name_acronym,first_name,last_name,full_name:`${first_name} ${last_name}`,team_name,team_colour}));
  const race = session.session_type === 'Race', total = race ? 32 : session.session_type === 'Qualifying' ? 16 : 24;
  drivers.forEach((driver,index) => {
    let cursor = start + (race ? 0 : index*2800);
    position.push({driver_number:driver.driver_number, date:new Date(start).toISOString(), position:index+1});
    for (let lap=1;lap<=total;lap++) {
      const lap_duration = 71.3 + index*.12 + Math.sin(lap*1.8+index)*.7 + (race ? 2.3 + (total-lap)*.025 : (total-lap)*.045) + (lap===15 ? 18 : 0);
      laps.push({driver_number:driver.driver_number, lap_number:lap, date_start:new Date(cursor).toISOString(), lap_duration, duration_sector_1:lap_duration*.32, duration_sector_2:lap_duration*.36, duration_sector_3:lap_duration*.32, is_pit_out_lap:lap===16});
      cursor+=lap_duration*1000;
      const rank = lap>8 && index<2 ? 2-index : index+1;
      position.push({driver_number:driver.driver_number,date:new Date(cursor).toISOString(),position:rank});
    }
    stints.push({driver_number:driver.driver_number,stint_number:1,lap_start:1,lap_end:15,compound:race?'MEDIUM':'SOFT'},{driver_number:driver.driver_number,stint_number:2,lap_start:16,lap_end:total,compound:race?'HARD':'SOFT'});
  });
  if(race) {
    const end=Math.max(...laps.map(l=>Date.parse(l.date_start)+l.lap_duration*1000));
    for(let at=start;at<=end;at+=4000) {
      const order=drivers.map(driver=>({driver,rank:position.filter(p=>p.driver_number===driver.driver_number && Date.parse(p.date)<=at).at(-1)?.position})).sort((a,b)=>a.rank-b.rank);
      let gapToLeader=0;
      for(const {driver,rank} of order) {
        const interval=rank===1?null:Math.max(.6,1.15+((rank*17)%13)*.18+.2*Math.sin((at-start)/24000+rank));
        if(interval!==null)gapToLeader+=interval;
        intervals.push({driver_number:driver.driver_number,date:new Date(at).toISOString(),interval,gap_to_leader:rank===1?null:gapToLeader});
      }
    }
  }
  return {drivers,laps,position,stints,intervals,weather:[{date:new Date(start).toISOString(),air_temperature:22.4,track_temperature:35.8,rainfall:0,wind_speed:4.1}],race_control:[{date:new Date(start).toISOString(),message:'Demonstratie gestart. Alle tijden en posities zijn gesimuleerd.',category:'Other'},{date:new Date(start+600000).toISOString(),message:'GREEN LIGHT — demonstratie van sessieberichten',category:'Flag',flag:'GREEN',scope:'Track'},...[
    [610,'YELLOW','TimingSector',1,'Gele vlag — sector 1'],
    [720,'CLEAR','TimingSector',1,'Baan vrijgegeven — sector 1'],
    [900,'RED','Track',null,'RED FLAG'],
    [1000,'CLEAR','Track',null,'TRACK CLEAR'],
    [1080,'GREEN','Track',null,'GREEN LIGHT - PIT EXIT OPEN'],
    [1200,'DOUBLE YELLOW','TimingSector',2,'Dubbel geel — sector 2'],
    [1800,'CLEAR','TimingSector',2,'Baan vrijgegeven — sector 2'],
  ].map(([offset,flag,scope,sector,message])=>({date:new Date(start+offset*1000).toISOString(),category:'Flag',flag,scope,sector,message}))]};
}

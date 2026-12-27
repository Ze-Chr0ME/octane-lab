'use strict';

const { SUPERSONIC, BOOST_PADS, GROUND_Z, HIGH_AIR_Z } = require('./field');
const MODEL_VERSION = 7;
const speed = v => v ? Math.hypot(v.x, v.y, v.z) : 0;
const ref = v => typeof v === 'number' ? v : v?.active ? v.actor : null;
const scalar = a => a.Int ?? a.Byte ?? a.Float ?? a.Boolean ?? a.String;
const blankFull = () => Object.fromEntries(['boostUsed','boostCollected','bigPads','smallPads','stolenBigPads',
  'timeZeroBoost','timeFullBoost','timeSupersonic','timeGround','timeLowAir','timeHighAir','distance','timePlayed'].map(k => [k,0]));
const statTypes = { shot:'shot', shotongoal:'shot', save:'save', epicsave:'epicSave', assist:'assist',
  aerialgoal:'aerialGoal', backwardsgoal:'backwardsGoal', bicyclegoal:'bicycleGoal', longgoal:'longGoal',
  turtlegoal:'turtleGoal', poolshot:'poolShot', lowfive:'lowFive', highfive:'highFive' };
const playlists = {
  1:['Duel','duel'], 2:['Doubles','doubles'], 3:['Standard','standard'], 4:['Chaos','chaos'],
  6:['Private Match','private'], 10:['Ranked Duel','duel',true], 11:['Ranked Doubles','doubles',true],
  13:['Ranked Standard','standard',true], 15:['Snow Day','snowday'], 17:['Hoops','hoops'], 18:['Rumble','rumble'],
  22:['Tournament','tournament'], 23:['Dropshot','dropshot'], 27:['Ranked Hoops','hoops',true],
  28:['Ranked Rumble','rumble',true], 29:['Ranked Dropshot','dropshot',true], 30:['Ranked Snow Day','snowday',true],
  34:['Tournament','tournament'], 38:['Heatseeker','heatseeker'], 43:['Heatseeker Doubles','heatseeker']
};
const counterEvents = { MatchShots:'shot', MatchSaves:'save', MatchAssists:'assist',
  MatchAerialHits:'aerialHit', MatchBicycleHits:'bicycleHit', MatchCenters:'center', MatchClears:'clear', MatchFlipResets:'flipReset' };
const priCounters = { MatchAerialHits:'aerialHits', MatchBicycleHits:'bicycleHits', MatchCenters:'centers',
  MatchClears:'clears', MatchFirstTouches:'firstTouches', MatchFlipResets:'flipResets', Dodges:'dodges', SelfDemolitions:'selfDemos' };
const blankPri = () => ({ aerialHits:0,bicycleHits:0,centers:0,clears:0,firstTouches:0,flipResets:0,dodges:0,selfDemos:0,
  ping:null,partyLeader:null,steering:null,title:null,clubId:null,carBody:null,camera:null,ballCamPct:null,distractedSec:0 });
function remoteId(unique) {
  const r = unique?.remote_id;
  if (!r) return null;
  if (r.Epic) return `epic:${r.Epic}`;
  if (r.Steam) return `steam:${r.Steam}`;
  for (const [platform,v] of Object.entries(r)) {
    const id = typeof v === 'object' ? v.online_id ?? v.xuid ?? v.id : v;
    if (id != null) return `${({PlayStation:'ps4',Xbox:'xboxone',Switch:'switch'})[platform] || platform.toLowerCase()}:${id}`;
  }
  return null;
}
function playerLine(p) {
  const f = p.PlayerID?.fields || {}, platform = (p.Platform?.value || f.Platform?.value || '').replace(/^OnlinePlatform_/, '');
  const known = ['Epic','Steam','PS4','XboxOne','Switch'].includes(platform) ? platform : 'Unknown';
  const id = p.bBot ? `name:${p.Name}` : f.EpicAccountId ? `epic:${f.EpicAccountId}`
    : known === 'Steam' && f.Uid && f.Uid !== '0' ? `steam:${f.Uid}`
    : known !== 'Unknown' && p.OnlineID && p.OnlineID !== '0' ? `${known.toLowerCase()}:${p.OnlineID}` : `name:${p.Name}`;
  return { id, name:p.Name, platform:known, team:p.Team === 1 ? 1 : 0, bot:!!p.bBot,
    score:p.Score || 0, goals:p.Goals || 0, assists:p.Assists || 0, saves:p.Saves || 0, shots:p.Shots || 0, car:null, pri:blankPri() };
}

// No parser or filesystem dependencies: input is rrrocket's already decoded JSON.
function extract(json, { file = null } = {}) {
  const h = json.properties || {}, frames = json.network_frames?.frames || [], objects = json.objects || [];
  // Many updates reference the same property. Classify it once per object id.
  const properties = objects.map(name => {
    const key = name.slice(name.indexOf(':')+1);
    const kind = /^ReplicatedBoost(?:Amount)?$/.test(key) ? 'boost' : /ReplicatedPickupData$/.test(key) ? 'pickup'
      : /ReplicatedDemolish/.test(key) ? 'demo' : name.startsWith('TAGame.CameraSettingsActor_TA:') ? 'camera' : null;
    return {key,kind,counter:Object.hasOwn(counterEvents,key) ? counterEvents[key] : null,
      priCounter:Object.hasOwn(priCounters,key) ? priCounters[key] : null};
  }), unknownProperty = {key:'',kind:null,counter:null,priCounter:null};
  const players = (h.PlayerStats || []).map(playerLine), byId = new Map(players.map(p => [p.id,p]));
  const dateMatch = /^(\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d)-(\d\d)$/.exec(h.Date || '');
  const date = dateMatch ? new Date(...dateMatch.slice(1).map((n,i) => Number(n) - (i === 1 ? 1 : 0))).toISOString() : null;
  const score = [h.Team0Score || 0,h.Team1Score || 0];
  const m = { v:MODEL_VERSION, id:h.Id || null, guid:h.MatchGUID || null, file, map:h.MapName || null, date,
    matchType:h.MatchType || null, playlist:null, region:null, teamSize:h.TeamSize || 0, duration:h.TotalSecondsPlayed || 0, replayEnd:0,
    forfeit:false, overtime:false, overtimeStart:null, regulationEnd:null, score, winner:h.WinningTeam === 0 || h.WinningTeam === 1 ? h.WinningTeam : score[0] === score[1] ? null : score[0] > score[1] ? 0 : 1,
    players, goals:[], events:[], touches:[], pickups:[], kickoffs:[], tracks:{hz:10,t:[],ball:[],cars:{}}, full:{} };
  for (const p of players) { m.tracks.cars[p.id] = {p:[],yaw:[],boost:[],ss:[]}; m.full[p.id] = blankFull(); }
  const actors = new Map(), cars = new Set(), balls = new Set(), pris = new Set(), priHistory = [];
  const goalFrames = new Map(), goalNames = new Map();
  for (const g of h.Goals || []) {
    const scorer = players.find(p => p.name === g.PlayerName && p.team === g.PlayerTeam) || players.find(p => p.name === g.PlayerName);
    const goal = {t:0,frame:g.frame,team:g.PlayerTeam,scorer:scorer?.id || null,assister:null,ballSpeed:null};
    m.goals.push(goal); goalFrames.set(g.frame,goal); goalNames.set(g.frame,g.PlayerName);
  }
  const counters = new Map(), padStates = new Map(), demoTimes = new Map();
  let lastBallSpeed = null;
  let playlistId = null, networkGuid = null, secondsRemaining = null, gameStarted = false;
  let clockSeen = false, state = null, nextSample = 0, lastTime = 0, lastTouch = -Infinity, kickoffArmed = true;
  const carPri = a => {
    // Actor ids get reused: only follow the PRI actor this car was linked to.
    const pri = actors.get(a.pri ?? a.lastPri);
    if (pri?.kind !== 'pri') return null;
    if (a.priObj === null) a.priObj = pri; else if (a.priObj && a.priObj !== pri) return null;
    return pri;
  };
  const playerOf = a => {
    const pri = a?.kind === 'car' ? carPri(a) : a;
    if (pri?.kind !== 'pri') return null;
    if (pri.player) return pri.player;
    return pri.player = byId.get(pri.uid) || players.find(p => p.name === pri.name && (pri.team == null || pri.team === p.team)) || null;
  };
  const ballOf = () => balls.values().next().value;
  // Departed players/bots can be absent from the final header roster. Keep their
  // network identity when a demolition references them, including prior empty samples.
  const demoPlayerOf = a => {
    const known = playerOf(a);
    if (known || !a) return known;
    const pri = a.kind === 'car' ? actors.get(a.pri ?? a.lastPri) : a;
    if (pri?.kind !== 'pri' || !pri.name || (a.kind === 'car' && a.priObj && a.priObj !== pri)) return null;
    const id = pri.uid || `name:${pri.name}`;
    if (byId.has(id)) return pri.player = byId.get(id);
    const platform = {epic:'Epic',steam:'Steam',ps4:'PS4',xboxone:'XboxOne',switch:'Switch'}[id.split(':')[0]] || 'Unknown';
    const p = {id,name:pri.name,platform,team:pri.team ?? 0,bot:!!pri.bot,score:0,goals:0,assists:0,saves:0,shots:0,car:null,pri:blankPri()};
    players.push(p); byId.set(id,p); pri.player = p;
    const n = m.tracks.t.length;
    m.tracks.cars[id] = {p:Array(n*3).fill(null),yaw:Array(n).fill(null),boost:Array(n).fill(null),ss:Array(n).fill(0)};
    m.full[id] = blankFull();
    return p;
  };
  const pushSample = t => {
    m.tracks.t.push(t);
    const b = ballOf();
    if (b?.p) m.tracks.ball.push(Math.round(b.p.x),Math.round(b.p.y),Math.round(b.p.z));
    else m.tracks.ball.push(null,null,null);
    const live = new Map();
    for (const c of cars) { const p = playerOf(c); if (p && !c.hidden && c.p) live.set(p.id,c); }
    for (const p of players) {
      const c = live.get(p.id), tr = m.tracks.cars[p.id];
      if (!c) { tr.p.push(null,null,null); tr.yaw.push(null); tr.boost.push(null); tr.ss.push(0); continue; }
      tr.p.push(Math.round(c.p.x),Math.round(c.p.y),Math.round(c.p.z));
      const q = c.q;
      tr.yaw.push(q ? Math.round(Math.atan2(2*(q.w*q.z+q.x*q.y),1-2*(q.y*q.y+q.z*q.z))*180/Math.PI) : 0);
      tr.boost.push(c.boost == null ? null : Math.round(c.boost)); tr.ss.push(speed(c.v) >= SUPERSONIC ? 1 : 0);
    }
  };
  for (let frame = 0; frame < frames.length; frame++) {
    const f = frames[frame], t = f.time, dt = Math.max(0, f.delta || 0);
    const previousBall = ballOf();
    if (previousBall?.v && speed(previousBall.v) > 0) lastBallSpeed = speed(previousBall.v);
    // Left-hold samples: never use a state from later than the requested timestamp.
    while (nextSample / 10 < t - 1e-6) pushSample(nextSample++ / 10);
    // Integrate the previous replication state over the packet interval, skipping replay cuts (delta 0).
    const elapsed = f.delta == null ? Math.max(0,t-lastTime) : dt;
    for (const a of pris) {
      if (a.ping != null) { a.pingSum += a.ping*elapsed; a.pingSec += elapsed; }
      if (a.distracted) a.distractedSec += elapsed;
    }
    for (const c of cars) {
      const a = carPri(c); if (!a || !c.p || c.hidden) continue;
      if (a.carFrame !== frame) {
        a.carFrame = frame; a.carSec += elapsed;
        if (a.ballCam) a.ballCamSec += elapsed;
      }
      if (state !== 'Active') continue;
      const p = playerOf(a); if (!p) continue;
      const s = m.full[p.id], v = speed(c.v);
      s.timePlayed += dt; s.distance += v*dt;
      s[c.p.z < GROUND_Z ? 'timeGround' : c.p.z > HIGH_AIR_Z ? 'timeHighAir' : 'timeLowAir'] += dt;
      if (c.boost != null && c.boost <= 1) s.timeZeroBoost += dt;
      if (c.boost != null && c.boost >= 99) s.timeFullBoost += dt;
      if (v >= SUPERSONIC) s.timeSupersonic += dt;
    }
    for (const id of f.deleted_actors || []) {
      const a = actors.get(id); cars.delete(a); balls.delete(a); pris.delete(a); actors.delete(id);
    }
    for (const n of f.new_actors || []) {
      const old = actors.get(n.actor_id); cars.delete(old); balls.delete(old); pris.delete(old);
      const type = objects[n.object_id] || '', a = { type, name:json.names?.[n.name_id], p:n.initial_trajectory?.location || null };
      a.kind = /Archetypes\.Car\./.test(type) ? 'car' : /Archetypes\.Ball\./.test(type) ? 'ball' : /Default__PRI/.test(type) ? 'pri' : 'other';
      actors.set(n.actor_id,a); if (a.kind === 'car') cars.add(a); if (a.kind === 'ball') balls.add(a);
      if (a.kind === 'pri') {
        a.data = {}; a.pingSum = a.pingSec = a.carSec = a.ballCamSec = a.distractedSec = 0;
        pris.add(a); priHistory.push(a);
      }
    }
    const pending = [], statFeed = [], changedStats = [], hitTeams = [];
    let cameraUpdates;
    let kickoffSignal = false;
    for (const u of f.updated_actors || []) {
      const a = actors.get(u.actor_id), {key,kind,counter,priCounter} = properties[u.object_id] || unknownProperty;
      const at = u.attribute, val = scalar(at);
      if (key === 'ReplicatedStateName') {
        const next = json.names?.[val];
        if (next === 'Active') { gameStarted = true; if (state !== 'Active') kickoffSignal = true; }
        state = next;
      }
      if (key === 'ReplicatedGamePlaylist' && Number.isInteger(val)) playlistId = val;
      if (key === 'ReplicatedServerRegion' && typeof val === 'string') m.region = val || null;
      if (key === 'MatchGUID' && objects[u.object_id] === 'ProjectX.GRI_X:MatchGUID' && typeof val === 'string') networkGuid = val || null;
      if (key === 'MaxTeamSize' && !h.TeamSize && val > 0) m.teamSize = val;
      // Preserve the first replicated OT boundary; periodic snapshots repeat this flag.
      if (key === 'bOverTime' && val && m.overtimeStart == null) {
        m.overtimeStart = t; m.overtime = true;
      }
      // Regulation ends when the replicated game clock first falls to 0 after having run (OT keeps it at 0).
      if (key === 'SecondsRemaining' && typeof val === 'number') {
        secondsRemaining = val;
        if (val > 0) clockSeen = true; else if (clockSeen && m.regulationEnd == null && m.overtimeStart == null) m.regulationEnd = t;
      }
      if (key === 'ReplicatedRoundCountDownNumber' && val === 0) kickoffSignal = true;
      if (!a) continue;
      if (at.RigidBody) { a.p = at.RigidBody.location; a.q = at.RigidBody.rotation; a.v = at.RigidBody.linear_velocity; }
      else if (key === 'PlayerReplicationInfo') { a.pri = ref(at.ActiveActor); if (a.pri != null) { a.lastPri = a.pri; a.priObj = actors.get(a.pri) || null; } }
      else if (key === 'Vehicle') a.vehicle = ref(at.ActiveActor);
      else if (key === 'PlayerName') { a.name = val; a.player = null; }
      else if (key === 'bBot') a.bot = !!val;
      else if (key === 'UniqueId') { a.uid = remoteId(at.UniqueId); a.player = null; }
      else if (key === 'Team') { const team = actors.get(ref(at.ActiveActor)); a.team = /Team1$/.test(team?.type || '') ? 1 : /Team0$/.test(team?.type || '') ? 0 : null; }
      else if (key === 'bHidden') a.hidden = val;
      else if (kind === 'boost') {
        const amount = at.ReplicatedBoost?.boost_amount ?? val;
        if (typeof amount === 'number') pending.push({kind:'boost',a,amount:Math.max(0,Math.min(100,amount*100/255))});
      } else if (kind === 'pickup') {
        const pickup = at.PickupNew || at.Pickup;
        if (pickup) {
          const previous = padStates.get(u.actor_id); // per pad actor id: pads of one archetype are independent, keyframes re-create the actor object
          const taken = pickup.instigator != null && pickup.picked_up !== 255 && pickup.picked_up !== false;
          padStates.set(u.actor_id, taken);
          if (taken && !previous) pending.push({kind:'pickup',a,pickup});
        }
      } else if (kind === 'demo') pending.push({kind:'demo',data:at.DemolishExtended || at.Demolish || at.DemolishFx || Object.values(at)[0]});
      else if (counter && !priCounter) changedStats.push({a,val,type:counter,raw:key});
      else if (key === 'ReplicatedStatEvent') statFeed.push(objects[at.StatEvent?.object_id] || 'Unknown');
      else if (key === 'HitTeamNum' && val < 2) { if (a.hitTeam !== val) hitTeams.push(val); a.hitTeam = val; }
      else if (a.kind === 'pri') {
        if (priCounter && Number.isInteger(val)) {
          a.data[priCounter] = val;
          if (counter) changedStats.push({a,val,type:counter,raw:key});
        } else if (key === 'Ping' && typeof val === 'number') a.ping = val*4; // UE3 stores ping in 4 ms steps.
        else if (key === 'bIsDistracted') a.distracted = val;
        else if (key === 'PartyLeader') a.data.partyLeader = remoteId(at.PartyLeader);
        else if (key === 'SteeringSensitivity' && typeof val === 'number') a.data.steering = val;
        else if (key === 'Title') {
          const title = typeof val === 'number' ? json.names?.[val] : val;
          a.data.title = title && title !== 'None' ? title : null;
        } else if (key === 'ClubID') a.data.clubId = at.Int64 == null || String(at.Int64) === '0' ? null : String(at.Int64);
        else if (key === 'ClientLoadouts') a.loadout = at.TeamLoadout;
      } else if (kind === 'camera') {
        if (key === 'PRI') { a.cameraPriId = ref(at.ActiveActor); a.cameraPri = null; }
        else if (key === 'ProfileSettings' && at.CamSettings) {
          const {fov,height,angle,distance,stiffness,swivel,transition} = at.CamSettings;
          if ([fov,height,angle,distance,stiffness,swivel,transition].every(Number.isFinite))
            a.camera = {fov,height,angle,distance,stiffness,swivel,transition};
        } else if (key === 'bUsingSecondaryCamera') a.ballCam = val;
        else continue;
        (cameraUpdates ??= new Set()).add(a);
      }
    }
    // Camera settings may arrive before the PRI reference in the same frame.
    if (cameraUpdates) for (const a of cameraUpdates) {
      const pri = actors.get(a.cameraPriId);
      if (pri?.kind !== 'pri' || (a.cameraPri && a.cameraPri !== pri)) continue;
      a.cameraPri = pri;
      if (a.camera) pri.data.camera = a.camera;
      if (typeof a.ballCam === 'boolean') {
        pri.ballCam = a.ballCam; pri.ballCamSeen = true;
      }
    }
    for (const item of pending) {
      if (item.kind === 'boost') {
        const c = actors.get(item.a.vehicle); if (!c) continue;
        const p = playerOf(c), old = item.a.boost;
        if (p && old != null && state === 'Active') {
          const diff = item.amount-old;
          m.full[p.id][diff < 0 ? 'boostUsed' : 'boostCollected'] += Math.abs(diff);
        }
        item.a.boost = c.boost = item.amount;
      } else if (item.kind === 'pickup') {
        const c = actors.get(item.pickup.instigator), p = playerOf(c), at = item.a.p || c?.p; if (!p || !at) continue;
        // Map-specific pad names are not stable. Locate the standard pad nearest the pad actor (else the instigating car).
        let pad = null, dist = 300*300;
        for (const q of BOOST_PADS) { const d = (q.x-at.x)**2+(q.y-at.y)**2; if (d < dist) { dist = d; pad = q; } }
        if (!pad) continue;
        const big = pad.big;
        m.pickups.push({t,frame,player:p.id,big,pad:[pad.x,pad.y]});
        const s = m.full[p.id]; s[big ? 'bigPads' : 'smallPads']++;
        if (big && (p.team === 0 ? pad.y > 0 : pad.y < 0)) s.stolenBigPads++;
      } else {
        const d = item.data;
        // Respawn snapshots also send a reset payload: victim only, no source,
        // zero velocities. It is not another demolition (even several seconds later).
        const source = [d?.attacker_pri,d?.attacker,d?.goal_explosion_owner,d?.self_demo].some(v => ref(v) != null && ref(v) >= 0);
        if (!source && !d?.self_demolish) continue;
        const attacker = demoPlayerOf(actors.get(ref(d?.attacker_pri))) || demoPlayerOf(actors.get(ref(d?.attacker))), victim = demoPlayerOf(actors.get(ref(d?.victim)));
        // Demolishes replicate on several frames, and again (with the car links partly lost) when the victim respawns.
        // Same car pair or player pair within 3 s is one event; so is an attacker-less record for a recently demoed victim.
        const keys = [`car:${ref(d?.attacker) ?? ref(d?.attacker_pri)}>${ref(d?.victim)}`, `${attacker?.id}>${victim?.id}`], recent = k => t-(demoTimes.get(k) ?? -Infinity) < 3;
        // A victim-less record from an attacker who demoed recently is the same respawn echo, which lands up to ~5 s later.
        const dup = keys.some(recent) || (!attacker && victim && recent(`>${victim.id}`)) || (!victim && attacker && t-(demoTimes.get(`${attacker.id}>`) ?? -Infinity) < 5);
        if ((attacker || victim) && !dup) m.events.push({type:'demo',t,frame,player:attacker?.id || null,victim:victim?.id || null,raw:'Demolish'});
        if (!dup) { for (const k of keys) demoTimes.set(k,t); if (victim) demoTimes.set(`>${victim.id}`,t); if (attacker) demoTimes.set(`${attacker.id}>`,t); }
      }
    }
    for (const e of changedStats) {
      const p = playerOf(e.a); if (!p) continue;
      const key = `${p.id}:${e.type}`, seen = counters.has(key), old = counters.get(key) ?? 0; counters.set(key,e.val);
      // First sighting counts from 0, but only when it shows exactly 1: a higher first value is a late-seen baseline (join, keyframe).
      if (typeof e.val === 'number' && e.val > old && (seen || e.val === 1)) for (let n = old; n < e.val; n++) m.events.push({type:e.type,t,frame,player:p.id,raw:e.raw});
    }
    for (const raw of statFeed) {
      const name = raw.split('.').pop(), type = statTypes[name.toLowerCase()] || 'other';
      // Ordinary feed events duplicate PRI counters. Awards carry no player reference; they are attributed after the pass.
      // Demolishes come from the car attributes (they carry the victim); the feed's copy is dropped.
      if (!['shot','save','assist'].includes(type) && !/^demol/i.test(name)) m.events.push({type,t,frame,player:null,raw});
    }
    const b = ballOf();
    if (b?.p) {
      const centre = Math.abs(b.p.x) < 10 && Math.abs(b.p.y) < 10 && Math.abs(b.p.z-93) < 10;
      if (centre && speed(b.v) < 10 && state !== 'Active') kickoffArmed = true;
      if (kickoffArmed && (kickoffSignal || (state === 'Active' && speed(b.v) > 10))) { m.kickoffs.push({t,frame}); kickoffArmed = false; }
      // Velocity jumps can also find same-team touches, which HitTeamNum alone misses.
      const jump = b.lastV && b.v ? Math.hypot(b.v.x-b.lastV.x,b.v.y-b.lastV.y,b.v.z-b.lastV.z) : 0;
      if (state === 'Active' && (hitTeams.length || jump > 250) && t-lastTouch > 0.1) {
        const team = hitTeams.at(-1) ?? b.hitTeam;
        // A bare velocity jump also fires on bounces, so it needs a car close by at a compatible height.
        const reach = hitTeams.length ? 250 : 200;
        let nearest = null, dist = reach*reach;
        for (const c of cars) {
          const p = playerOf(c); if (!p || c.hidden || !c.p || (team != null && p.team !== team)) continue;
          if (!hitTeams.length && Math.abs(c.p.z-b.p.z) > 150) continue;
          const d = (c.p.x-b.p.x)**2+(c.p.y-b.p.y)**2+(c.p.z-b.p.z)**2;
          if (d < dist) { dist = d; nearest = p; }
        }
        if (nearest) { m.touches.push({t,frame,player:nearest.id,team:nearest.team}); lastTouch = t; }
      }
      b.lastV = b.v;
    }
    const goal = goalFrames.get(frame);
    if (goal) {
      goal.t = t; goal.ballSpeed = lastBallSpeed == null ? null : Math.round(lastBallSpeed*0.036);
      // Some Epic accounts have different names in Goals and PlayerStats. PRI UniqueId links the alias.
      if (!goal.scorer) for (const a of actors.values()) if (a.kind === 'pri' && a.name === goalNames.get(frame)) {
        goal.scorer = playerOf(a)?.id || null; if (goal.scorer) break;
      }
    }
    while (nextSample / 10 <= t + 1e-6) pushSample(nextSample++ / 10);
    lastTime = t;
  }
  m.replayEnd = lastTime;
  m.guid ||= networkGuid;
  m.forfeit = gameStarted && !m.overtime && m.regulationEnd == null && secondsRemaining > 0;
  if (playlistId != null) {
    const [name,category,ranked = false] = playlists[playlistId] ||
      [`Playlist ${playlistId}`, ['duel','doubles','standard','chaos'][m.teamSize-1] ?? 'other'];
    m.playlist = {id:playlistId,name,ranked,category};
  }
  // Keyframes can replace the PRI actor. Merge replicated fields and measured time by player.
  const times = new Map(), byUid = new Map();
  for (const a of priHistory) {
    const p = playerOf(a); if (!p) continue;
    if (a.uid) byUid.set(a.uid,p.id);
    Object.assign(p.pri,a.data);
    const body = a.loadout?.[p.team === 1 ? 'orange' : 'blue']?.body;
    if (Number.isInteger(body)) p.pri.carBody = body;
    p.pri.distractedSec += a.distractedSec;
    let s = times.get(p.id);
    if (!s) times.set(p.id,s = {pingSum:0,pingSec:0,lastPing:null,carSec:0,ballCamSec:0,ballCamSeen:false});
    s.pingSum += a.pingSum; s.pingSec += a.pingSec; s.lastPing = a.ping ?? s.lastPing;
    s.carSec += a.carSec; s.ballCamSec += a.ballCamSec; s.ballCamSeen ||= a.ballCamSeen;
  }
  for (const p of players) {
    const s = times.get(p.id); if (!s) continue;
    p.pri.ping = s.pingSec ? s.pingSum/s.pingSec : s.lastPing;
    p.pri.ballCamPct = s.ballCamSeen ? (s.carSec ? s.ballCamSec/s.carSec*100 : 0) : null;
    p.pri.partyLeader = byId.get(p.pri.partyLeader)?.id ?? byUid.get(p.pri.partyLeader) ?? null;
  }
  // Attribute stat-feed awards: save-type to the player whose save counter rose within 1 s, goal-type to the nearest goal's scorer within 2 s.
  const near = (list,e,w) => list.reduce((best,x) => Math.abs(x.t-e.t) <= w && (!best || Math.abs(x.t-e.t) < Math.abs(best.t-e.t)) ? x : best,null);
  const saves = m.events.filter(e => e.type === 'save'), shots = m.events.filter(e => e.type === 'shot');
  for (const e of m.events) {
    if (e.player != null || e.type === 'demo') continue;
    if (e.type === 'epicSave') e.player = near(saves,e,1)?.player ?? null;
    else if (e.type === 'poolShot') e.player = near(shots,e,1)?.player ?? null;
    else if (/Goal$/.test(e.type)) e.player = near(m.goals.filter(g => g.scorer),e,2)?.scorer ?? null;
  }
  for (const g of m.goals) {
    if (!frames[g.frame]) g.t = Math.min(lastTime,g.frame/(h.RecordFPS || 30));
    const assist = m.events.find(e => e.type === 'assist' && Math.abs(e.t-g.t) < 2 && byId.get(e.player)?.team === g.team);
    g.assister = assist?.player || null;
  }
  return m;
}

module.exports = { extract, MODEL_VERSION };

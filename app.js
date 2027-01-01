const navButtons = [...document.querySelectorAll('[data-page]')];
const homePage = document.getElementById('page-Home');
const placeholder = document.getElementById('page-placeholder');
const sidebar = document.getElementById('sidebar');
const title = document.getElementById('sectionTitle');
const description = document.getElementById('sectionDescription');
const panelTitle = document.getElementById('panelTitle');
const panelText = document.getElementById('panelText');

const CURRENT_SEASON_KEY = 'umow_current_season';
const ACTIVE_SEASON_KEY = 'umow_active_season';
function readSeason(key, fallback = 1) {
  const value = Number.parseInt(localStorage.getItem(key) || String(fallback), 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}
function getCurrentSeason() { return readSeason(CURRENT_SEASON_KEY, 1); }
function getActiveSeason() { return Math.min(readSeason(ACTIVE_SEASON_KEY, getCurrentSeason()), getCurrentSeason()); }
function seasonStorageKey(name, season = getActiveSeason()) { return 'umow_season_' + season + '_' + name; }
window.UMOWSeasonStore = {
  get season() { return getActiveSeason(); },
  get(key, fallback = null) { const value = localStorage.getItem(seasonStorageKey(key)); if (value === null) return fallback; try { return JSON.parse(value); } catch { return value; } },
  set(key, value) { localStorage.setItem(seasonStorageKey(key), JSON.stringify(value)); },
  remove(key) { localStorage.removeItem(seasonStorageKey(key)); },
  key(key) { return seasonStorageKey(key); }
};

const DB_NAME = 'umow_contestant_database';
const DB_VERSION = 6;
function openContestantDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('contestants')) {
        const store = db.createObjectStore('contestants', { keyPath: 'id' });
        store.createIndex('season', 'season', { unique: false });
      }
      if (!db.objectStoreNames.contains('majorAwardPhotos')) {
        const photos = db.createObjectStore('majorAwardPhotos', { keyPath: 'id' });
        photos.createIndex('season', 'season', { unique: false });
      }
      if (!db.objectStoreNames.contains('swimwearPhotos')) {
        const photos = db.createObjectStore('swimwearPhotos', { keyPath: 'id' });
        photos.createIndex('season', 'season', { unique: false });
      }
      if (!db.objectStoreNames.contains('fashionHousePhotos')) {
        const photos = db.createObjectStore('fashionHousePhotos', { keyPath: 'id' });
        photos.createIndex('season', 'season', { unique: false });
      }
      if (!db.objectStoreNames.contains('syncOutbox')) {
        const outbox = db.createObjectStore('syncOutbox', { keyPath: 'id' });
        outbox.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function dbRequest(mode, operation) {
  const db = await openContestantDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('contestants', mode);
    const store = tx.objectStore('contestants');
    let request;
    try { request = operation(store); } catch (error) { reject(error); return; }
    tx.oncomplete = () => { db.close(); resolve(request?.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
const countryPool = ["Albania","Algeria","Andorra","Angola","Argentina","Australia","Austria","Bahamas","Barbados","Belarus","Belgium","Bolivia","Bosnia and Herzegovina","Brazil","Bulgaria","Cambodia","Cameroon","Canada","Cape Verde","Chile","China","Colombia","Costa Rica","Croatia","Cuba","Czechia (Czech Republic)","Denmark","Dominica","Dominican Republic","Ecuador","Egypt","El Salvador","Estonia","Ethiopia","Fiji","Finland","France","Germany","Ghana","Greece","Guatemala","Honduras","Hungary","Iceland","India","Indonesia","Iran","Ireland","Italy","Jamaica","Japan","Jordan","Kazakhstan","Kenya","Kuwait","Latvia","Liechtenstein","Lithuania","Luxembourg","Malaysia","Malta","Mexico","Moldova","Monaco","Mongolia","Montenegro","Morocco","Nepal","Netherlands","New Zealand","Nicaragua","Nigeria","North Macedonia","Norway","Pakistan","Panama","Papua New Guinea","Paraguay","Peru","Philippines","Poland","Portugal","Qatar","Romania","Russia","Rwanda","Samoa","Saudi Arabia","Senegal","Serbia","Slovakia","Slovenia","South Africa","South Korea","South Sudan","Spain","Sweden","Switzerland","Taiwan","Thailand","Tonga","Tunisia","Türkiye","Ukraine","United Arab Emirates","United Kingdom","United States","Uruguay","Venezuela","Vietnam"];
async function getContestants() {
  // IndexedDB indexes use strict key types. Older local snapshots may contain
  // season values as strings ("1"/"2"), so getAll(seasonNumber) can return
  // an empty list even though the contestant records are present.
  const everyRecord = (await dbRequest('readonly', store => store.getAll())) || [];
  const activeSeason = Number(getActiveSeason());
  const all = everyRecord.filter(person => Number(person.season) === activeSeason);

  // Season 3 is repaired against the owner's exact 110-country pool.
  // Preserve every valid, unique assignment; only invalid, blank, or later
  // duplicate assignments are replaced. Other seasons are left untouched.
  if (activeSeason === 3) {
    const approved = new Set(countryPool);
    const used = new Set();
    const needsRepair = [];
    for (const person of all) {
      const country = String(person.country || '').trim();
      if (approved.has(country) && !used.has(country)) {
        used.add(country);
      } else {
        needsRepair.push(person);
      }
    }
    const available = countryPool.filter(country => !used.has(country)).sort(() => Math.random() - 0.5);
    if (available.length >= needsRepair.length) {
      for (const person of needsRepair) {
        person.country = available.shift();
        person.updatedAt = Date.now();
        await saveContestant(person);
      }
    } else if (needsRepair.length) {
      console.error('Season 3 country validation skipped: not enough unused approved countries to repair every invalid or duplicate assignment.');
    }
  } else {
    // Retain the legacy missing-country fill behavior for other seasons.
    const assigned = new Set(all.map(person => person.country).filter(Boolean));
    const available = countryPool.filter(country => !assigned.has(country)).sort(() => Math.random() - 0.5);
    const missing = all.filter(person => !person.country);
    for (const person of missing) {
      const country = available.shift();
      if (!country) break;
      person.country = country;
      person.updatedAt = Date.now();
      await saveContestant(person);
    }
  }
  return all.sort((a,b) => String(a.country || '').localeCompare(String(b.country || ''), undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name));
}
async function saveContestant(record) {
  const result = await dbRequest('readwrite', store => store.put(record));
  window.UMOWCloudSync?.queueRecord(record.season, 'indexeddb_contestants', record.id, record).catch(error => console.warn('UMW sync queue:', error));
  return result;
}
async function carryOverContestants(sourceSeason, targetSeason) {
  const source = (await dbRequest('readonly', store => store.index('season').getAll(sourceSeason))) || [];
  const existing = (await dbRequest('readonly', store => store.index('season').getAll(targetSeason))) || [];
  if (!source.length) throw new Error('No contestants found in Season ' + sourceSeason + ' to carry over.');
  const existingNames = new Set(existing.map(person => normalizeContestantName(person.name)));
  const usedCountries = new Set(existing.map(person => person.country).filter(Boolean));
  const availableCountries = countryPool.filter(country => !usedCountries.has(country)).sort(() => Math.random() - 0.5);
  const missing = source.filter(person => !existingNames.has(normalizeContestantName(person.name)));
  if (existing.length + missing.length > 110) throw new Error('The season cannot exceed 110 contestants.');
  if (missing.length > availableCountries.length) throw new Error('There are not enough unused countries to carry over every contestant.');
  let copied = 0;
  for (const person of missing) {
    const profile = generateProfile();
    const clone = { ...person, id: 's' + targetSeason + '_carry_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9), season: targetSeason, country: availableCountries.shift(), ...profile, createdAt: Date.now(), updatedAt: Date.now(), carriedOverFromSeason: sourceSeason };
    await saveContestant(clone);
    existingNames.add(normalizeContestantName(clone.name));
    copied++;
  }
  return { copied, total: existing.length + copied, sourceTotal: source.length };
}
function normalizeContestantName(value) { return String(value||'').normalize('NFKC').trim().replace(/\\s+/g,' ').toLocaleUpperCase(); }
function findDuplicateContestantName(name,people,excludeId=null) { const normalized=normalizeContestantName(name); return people.find(person=>person.id!==excludeId&&normalizeContestantName(person.name)===normalized)||null; }
async function deleteContestant(id) {
  const record = (await dbRequest('readonly', store => store.get(id))) || null;
  const result = await dbRequest('readwrite', store => store.delete(id));
  if (record) window.UMOWCloudSync?.queueDelete(record.season, 'indexeddb_contestants', id).catch(error => console.warn('UMW sync queue:', error));
  return result;
}

const occupations = ["Commercial Airline Pilot","Military Pilot","Helicopter Pilot","Aircraft Maintenance Engineer","Aerospace Engineer","Civil Engineer","Structural Engineer","Geotechnical Engineer","Transportation Engineer","Environmental Engineer","Mechanical Engineer","Automotive Engineer","Aerospace Systems Engineer","Electrical Engineer","Electronics Engineer","Power Systems Engineer","Telecommunications Engineer","Computer Engineer","Software Engineer","Frontend Software Developer","Backend Software Developer","Full-Stack Developer","Mobile App Developer","Game Developer","Cybersecurity Analyst","Data Scientist","Artificial Intelligence Engineer","Cloud Solutions Architect","Network Engineer","Systems Administrator","Chemical Engineer","Petroleum Engineer","Mining Engineer","Industrial Engineer","Manufacturing Engineer","Robotics Engineer","Mechatronics Engineer","Biomedical Engineer","Marine Engineer","Naval Architect","Renewable Energy Engineer","Architect","Interior Architect","Landscape Architect","Urban Planner","Construction Project Manager","Quantity Surveyor","Building Surveyor","Real Estate Developer","Real Estate Broker","Property Manager","Medical Doctor","Cardiologist","Dermatologist","Pediatrician","Orthopedic Surgeon","General Surgeon","Anesthesiologist","Radiologist","Psychiatrist","Neurologist","Emergency Medicine Physician","Family Medicine Physician","Dentist","Orthodontist","Pharmacist","Registered Nurse","Physical Therapist","Occupational Therapist","Medical Laboratory Scientist","Radiologic Technologist","Veterinarian","Clinical Psychologist","Nutritionist-Dietitian","Public Health Specialist","Lawyer","Corporate Attorney","Criminal Defense Lawyer","Judge","Diplomat","Foreign Service Officer","Political Scientist","Economist","Financial Analyst","Investment Banker","Portfolio Manager","Accountant","Auditor","Actuary","Management Consultant","Business Development Director","Chief Executive Officer","Startup Founder","Marketing Director","Brand Strategist","Digital Marketing Specialist","Public Relations Director","Human Resources Director","Talent Acquisition Manager","Operations Director","Supply Chain Manager","International Trade Specialist","Entrepreneur","Restaurant Owner","Hotel General Manager","Hospitality Executive","Executive Chef","Pastry Chef","Sommelier","Food Scientist","Fashion Designer","Creative Director","Luxury Brand Manager","Jewelry Designer","Industrial Designer","Graphic Designer","UX/UI Designer","Photographer","Fashion Photographer","Film Director","Film Producer","Screenwriter","Cinematographer","Actor","Television Presenter","Radio Broadcaster","Journalist","News Anchor","Sports Commentator","Singer","Recording Artist","Music Producer","Composer","Concert Pianist","Violinist","Professional Dancer","Choreographer","Theater Performer","Stand-up Comedian","Author","Novelist","University Professor","Research Scientist","Physicist","Marine Biologist","Conservation Scientist","Environmental Researcher","High School Teacher","University Lecturer","School Principal","Professional Footballer","Professional Basketball Player","Professional Volleyball Player","Professional Tennis Player","Olympic Swimmer","Professional Boxer","Mixed Martial Artist","Track and Field Athlete","Professional Golfer","Rugby Player","Formula Racing Driver","Sports Coach","Personal Trainer","Strength and Conditioning Coach","Sports Physiotherapist","Firefighter","Police Officer","Detective","Military Officer","Naval Officer","Coast Guard Officer","Intelligence Analyst","Humanitarian Aid Worker","NGO Program Director","UN Program Officer","Wildlife Conservationist","Professional Model","Commercial Model","Fitness Model","Runway Model","Male Grooming Specialist","Barber","Celebrity Hairstylist","Professional Makeup Artist","Travel Photographer","Adventure Tour Guide","Air Traffic Controller","Flight Attendant","Luxury Travel Consultant","Event Producer","Wedding Planner","Art Curator","Museum Director","Gallery Owner","Professional Chef","Coffee Roaster","Craft Brewer","Winemaker","Farmer","Agricultural Scientist","Forestry Specialist","Fisheries Officer","General Practitioner","Internal Medicine Physician","Ophthalmologist","Optometrist","Otolaryngologist (ENT Specialist)","Neurosurgeon","Cardiothoracic Surgeon","Plastic and Reconstructive Surgeon","Vascular Surgeon","Colorectal Surgeon","Urologist","Obstetrician-Gynecologist (OB-GYN)","Reproductive Endocrinologist","Maternal-Fetal Medicine Specialist","Pediatric Surgeon","Pediatric Cardiologist","Pediatric Neurologist","Neonatologist","Gastroenterologist","Hepatologist","Nephrologist","Pulmonologist","Endocrinologist","Rheumatologist","Oncologist","Hematologist","Infectious Disease Specialist","Allergist and Immunologist","Geriatrician","Pathologist","Dermatopathologist","Interventional Radiologist","Nuclear Medicine Physician","Pain Medicine Specialist","Sports Medicine Physician","Physical Medicine and Rehabilitation Physician","Sleep Medicine Specialist","Forensic Pathologist","Oral and Maxillofacial Surgeon","Periodontist","Endodontist","Prosthodontist","Pediatric Dentist","Veterinary Surgeon","Veterinary Cardiologist","Clinical Nurse Specialist","Nurse Practitioner","Nurse Anesthetist","Bridge Engineer","Highway Engineer","Railway Engineer","Water Resources Engineer","Hydraulic Engineer","Coastal Engineer","Earthquake Engineer","Fire Protection Engineer","Building Services Engineer","Geotechnical Design Engineer","Construction Engineer","Site Engineer","Project Engineer","Survey Engineer","Municipal Engineer","Sanitary Engineer","Wastewater Engineer","Environmental Remediation Engineer","HVAC Engineer","Thermal Engineer","Energy Systems Engineer","Power Electronics Engineer","Control Systems Engineer","Instrumentation Engineer","Embedded Systems Engineer","Semiconductor Engineer","Microelectronics Engineer","RF Engineer","Wireless Communications Engineer","Satellite Communications Engineer","Antenna Engineer","Optical Engineer","Photonics Engineer","Acoustical Engineer","Automotive Design Engineer","Vehicle Dynamics Engineer","Motorsport Engineer","Aviation Engineer","Flight Test Engineer","Aircraft Design Engineer","Propulsion Engineer","Avionics Engineer","Spacecraft Engineer","Rocket Propulsion Engineer","Turbine Engineer","Manufacturing Process Engineer","Quality Assurance Engineer","Quality Control Engineer","Reliability Engineer","Materials Engineer","Metallurgical Engineer","Polymer Engineer","Ceramic Engineer","Welding Engineer","Corrosion Engineer","Process Engineer","Bioprocess Engineer","Food Process Engineer","Pharmaceutical Engineer","Clinical Engineer","Rehabilitation Engineer","Tissue Engineer","Genetic Engineer","Agricultural Engineer","Irrigation Engineer","Aquaculture Engineer","Forest Engineer","Petrochemical Engineer","Reservoir Engineer","Drilling Engineer","Production Engineer (Oil and Gas)","Pipeline Engineer","Subsea Engineer","Offshore Engineer","Marine Systems Engineer","Shipbuilding Engineer","Port and Harbor Engineer","Ocean Engineer","Dredging Engineer","Explosives Engineer","Safety Engineer","HSE Engineer","Fire Safety Engineer","Ergonomics Engineer","Human Factors Engineer","Systems Integration Engineer","Systems Engineering Specialist","Automation Engineer","Industrial Automation Engineer","PLC Engineer","Robotics Systems Engineer","Artificial Intelligence Research Engineer","Machine Learning Engineer","Computer Vision Engineer","Natural Language Processing Engineer","Data Platform Engineer","Database Engineer","DevOps Engineer","Site Reliability Engineer","Platform Engineer","Application Security Engineer","Penetration Testing Specialist","Blockchain Engineer","Distributed Systems Engineer","AR/VR Engineer","Game Engine Engineer","Web Performance Engineer","Accessibility Engineer"];
const mantras = ['Dream boldly. Work silently. Shine globally.','Discipline today, greatness tomorrow.','Be the reason someone believes in excellence.','Stay humble, stay hungry, stay extraordinary.','Lead with courage and live with purpose.','Success is built one brave step at a time.','Make every opportunity a masterpiece.','Character is the crown that never fades.','Choose kindness. Pursue greatness.','The best version of me is still becoming.'];
const achievements = ['Recognized for outstanding leadership in the community','Awarded for excellence in professional practice','Founded a volunteer initiative supporting young people','Won a regional talent and performance competition','Completed an international professional certification','Recognized for athletic excellence and sportsmanship','Led a successful environmental awareness campaign','Received an academic distinction for outstanding performance','Featured as an emerging leader in his field','Organized a charity project for underserved families','Earned recognition for creative and artistic work','Represented his institution in a national competition'];
const hobbies = ['Traveling','Photography','Swimming','Hiking','Cooking','Playing the piano','Reading biographies','Volunteering','Fitness training','Playing basketball','Dancing','Painting','Cycling','Scuba diving','Learning languages','Playing guitar','Gardening','Running','Chess','Exploring different cultures'];
function pick(list) { return list[Math.floor(Math.random() * list.length)]; }
function generateProfile() {
  const chosen = [];
  while (chosen.length < 3) { const item = pick(achievements); if (!chosen.includes(item)) chosen.push(item); }
  const pastimes = [];
  while (pastimes.length < 4) { const item = pick(hobbies); if (!pastimes.includes(item)) pastimes.push(item); }
  return { occupation: pick(occupations), mantra: pick(mantras), achievements: chosen, hobbies: pastimes };
}
function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
function updateSeasonDashboard(count) {
  const node = document.getElementById('contestantCount');
  if (node) node.textContent = String(count);
}
async function renderSeason() {
  const current = getCurrentSeason(), active = getActiveSeason();
  const selector = document.getElementById('seasonSelector');
  if (selector) {
    selector.innerHTML = '';
    for (let i = 1; i <= current; i++) { const option = document.createElement('option'); option.value = String(i); option.textContent = 'SEASON ' + i; selector.appendChild(option); }
    selector.value = String(active);
  }
  document.querySelectorAll('[data-season-label]').forEach(node => node.textContent = 'SEASON ' + active);
  const fashionHouseNav=document.querySelector('[data-page="Fashion Houses Announcement"]');
  if(fashionHouseNav) fashionHouseNav.hidden=active<3;
  const bdsmNav=document.querySelector('[data-page="BDSM Competition"]');
  if(bdsmNav) bdsmNav.hidden=active<3;
  const seasonNumber = document.getElementById('seasonNumber');
  if (seasonNumber) seasonNumber.textContent = String(active).padStart(2, '0');
  try { const contestants = await getContestants(); updateSeasonDashboard(contestants.length); } catch (error) { console.error(error); }
  if (document.getElementById('page-Contestants')?.classList.contains('active')) renderContestants();
}
document.getElementById('seasonSelector')?.addEventListener('change', event => {
  const selected = Number.parseInt(event.target.value, 10);
  if (Number.isInteger(selected) && selected > 0 && selected <= getCurrentSeason()) {
    localStorage.setItem(ACTIVE_SEASON_KEY, String(selected));
    renderSeason();
    const activePage = document.querySelector('.page.active');
    if (activePage?.id === 'page-placeholder') showPage(title.textContent);
  }
});


const preliminaryDefaults = [["Grand Introduction Showcase","Best Introduction Award"],["Dynamic Duo Challenge","Best Duo Chemistry Award"],["Triple Impact Challenge","Best Trio Performance Award"],["Fourfold Excellence Challenge","Best Quartet Performance Award"],["Unity in Motion: Group Presentation","Best Group Presentation Award"],["Oratory & Influence Challenge","Best Public Speaker Award"],["Ultimate Endurance Challenge","Endurance Excellence Award"],["Calvin Klein Model Showcase","Calvin Klein Model of the Year"],["Couture Catwalk Challenge","Couture Runway Excellence Award"],["The Brand Ambassador Challenge","Best Commercial Performance Award"],["Heritage in Motion: Host Country Couture","Cultural Couture Excellence Award"],["The Face of UMW Challenge","Best Facial Features Award"],["The Art of Performance Challenge","Best Acting Performance Award"],["Worldwise Challenge","General Knowledge Excellence Award"],["The Leadership Legacy Challenge","Leadership Excellence Award"]];
const preliminaryJudges = ["BELAMI ONLINE","GAY HOOPLA","CORBIN FISHER","MEN.COM","FRAT MEN","SEAN CODY","PORNHUB","HELIXXX STUDIOS","CZECH HUNTER","WILLIAM HIGGINS","BOYFUN","NEXT DOOR STUDIOS","SAY UNCLE","ENGLISH LADS","FALCON STUDIOS"];
function getPreliminaryConfig() {
  const saved = window.UMOWSeasonStore.get('preliminary_config', null);
  return preliminaryDefaults.map((item,index) => ({ index, name: saved?.[index]?.name || item[0], defaultAward: item[1] }));
}
function setPreliminaryConfig(config) { window.UMOWSeasonStore.set('preliminary_config', config.map(item => ({name:item.name}))); }
function awardTitleFor(challenge) {
  const name = challenge.name.trim().replace(/\s+/g,' ');
  if (!name) return 'Award title will appear here';
  return name === preliminaryDefaults[challenge.index][0] ? preliminaryDefaults[challenge.index][1] : 'Best ' + name.replace(/Challenge|Showcase/gi,'').trim() + ' Award';
}
function getPreliminaryScores() { return window.UMOWSeasonStore.get('preliminary_scores', {}); }
function setPreliminaryScores(scores) { window.UMOWSeasonStore.set('preliminary_scores', scores); }
function getPreliminaryRuns() { return window.UMOWSeasonStore.get('preliminary_runs', {}); }
function setPreliminaryRuns(runs) { window.UMOWSeasonStore.set('preliminary_runs', runs); }
function getPublicVotes() { return window.UMOWSeasonStore.get('public_votes', {}); }
function setPublicVotes(votes) { window.UMOWSeasonStore.set('public_votes', votes); }
function averageScores(scores) {
  const valid = (scores || []).map(Number).filter(value => Number.isFinite(value) && value >= 0 && value <= 100);
  return valid.length ? valid.reduce((sum,value)=>sum+value,0)/valid.length : null;
}
function stableScore(seed) {
  let h=2166136261;
  for(let i=0;i<seed.length;i++){h^=seed.charCodeAt(i);h=Math.imul(h,16777619);}
  return (h>>>0)/4294967295;
}
function scoreFor(season,personId,challengeIndex,judgeIndex) {
  const personHash=stableScore(String(personId)+'|'+season);
  const judgeBias=(judgeIndex%5-2)*0.65;
  const challengeBias=(challengeIndex%4-1.5)*0.45;
  const variation=(stableScore([season,personId,challengeIndex,judgeIndex].join('|'))-.5)*17;
  return Math.max(70,Math.min(99.99,Number((84+personHash*8+judgeBias+challengeBias+variation).toFixed(2))));
}
function allPreliminaryComplete() { return Object.keys(getPreliminaryRuns()).length===15; }
function runPreliminaryChallenge(index,people,scores,runs,votes) {
  if(runs[index]) return false;
  const season=getActiveSeason();
  if(!scores[index]) scores[index]={};
  for(const person of people) {
    scores[index][person.id]=preliminaryJudges.map((_,judgeIndex)=>scoreFor(season,person.id,index,judgeIndex));
    votes[person.id]=(votes[person.id]||0)+1000+Math.floor(Math.random()*9001);
  }
  runs[index]={completedAt:Date.now(),contestants:people.length};
  return true;
}
async function renderPreliminaryChallenges() {
  const config=getPreliminaryConfig(),runs=getPreliminaryRuns();
  panelTitle.textContent='PRELIMINARY CHALLENGES';
  panelText.textContent='Run challenges individually or complete all 15. Scores, minor-award results and public votes are saved separately for this season.';
  const host=document.querySelector('.workspace-panel');
  const completed=Object.keys(runs).length;
  host.innerHTML='<div class="prelim-manager"><div class="prelim-intro"><span class="eyebrow">SEASON '+getActiveSeason()+' • 15 OFFICIAL EVENTS • 15-JUDGE PANEL</span><h2>Preliminary Challenge Lineup</h2><p>Each completed challenge generates built-in simulated scores from the 15-judge panel and adds 1,000–10,000 public votes to every contestant. Results remain hidden until you choose to reveal them.</p><div class="prelim-progress"><strong>'+completed+' / 15 CHALLENGES COMPLETED</strong><span>'+completed+' PUBLIC VOTING ROUNDS COMPLETED</span></div><div class="prelim-run-all"><button class="gold-button" id="runAllChallenges" '+(completed===15?'disabled':'')+'>RUN ALL 15 CHALLENGES</button><small>Already completed challenges will be skipped to prevent duplicate scores and votes.</small></div></div><div class="challenge-list">'+config.map(item=>'<article class="challenge-edit-card" data-challenge="'+item.index+'"><div class="challenge-number">'+String(item.index+1).padStart(2,'0')+'</div><div class="challenge-edit-fields"><label>CHALLENGE TITLE<input class="form-input challenge-name-input" data-index="'+item.index+'" value="'+escapeHTML(item.name)+'"></label><div class="linked-award"><span>PRELIMINARY MINOR AWARD</span><strong data-award-for="'+item.index+'">'+escapeHTML(awardTitleFor(item))+'</strong></div><span class="challenge-state">'+(runs[item.index]?'COMPLETED':'NOT YET RUN')+'</span></div><div class="challenge-card-actions"><button class="outline-button challenge-run-button" data-run-challenge="'+item.index+'" '+(runs[item.index]?'disabled':'')+'>'+(runs[item.index]?'COMPLETED':'RUN CHALLENGE')+'</button>'+(runs[item.index]?'<button class="outline-button" data-view-challenge="'+item.index+'">VIEW RESULTS</button>':'')+'</div></article>').join('')+'</div><div class="prelim-footer"><span>15 JUDGES • 15 CHALLENGE AWARDS • 15 JUDGE AWARDS</span><button class="gold-button" id="saveChallengeNames">SAVE CHALLENGE NAMES</button></div><p class="form-feedback" id="challengeSaveStatus" role="status"></p></div>';
  host.querySelectorAll('.challenge-name-input').forEach(input=>input.addEventListener('input',()=>{const item={index:Number(input.dataset.index),name:input.value};const award=host.querySelector('[data-award-for="'+item.index+'"]');if(award)award.textContent=awardTitleFor(item);}));
  document.getElementById('saveChallengeNames').addEventListener('click',()=>{const names=[...host.querySelectorAll('.challenge-name-input')].map(input=>({name:input.value.trim()}));if(names.some(item=>!item.name)){alert('Please enter a title for all 15 challenges.');return;}setPreliminaryConfig(names);renderPreliminaryChallenges();});
  host.querySelectorAll('[data-view-challenge]').forEach(button=>button.addEventListener('click',()=>renderChallengeScoreboard(Number(button.dataset.viewChallenge))));
  host.querySelectorAll('[data-run-challenge]').forEach(button=>button.addEventListener('click',async()=>{const people=await getContestants();if(!people.length){alert('Register contestants before running the preliminary challenges.');return;}if(!confirm('Run this challenge for all '+people.length+' contestants? This will generate scores and add one public voting round.'))return;const s=getPreliminaryScores(),r=getPreliminaryRuns(),v=getPublicVotes();runPreliminaryChallenge(Number(button.dataset.runChallenge),people,s,r,v);setPreliminaryScores(s);setPreliminaryRuns(r);setPublicVotes(v);renderPreliminaryChallenges();}));
  document.getElementById('runAllChallenges').addEventListener('click',async()=>{const people=await getContestants();if(!people.length){alert('Register contestants before running the preliminary challenges.');return;}if(!confirm('Run all remaining preliminary challenges for '+people.length+' contestants? Each remaining challenge adds one public voting round.'))return;const s=getPreliminaryScores(),r=getPreliminaryRuns(),v=getPublicVotes();for(let i=0;i<15;i++)runPreliminaryChallenge(i,people,s,r,v);setPreliminaryScores(s);setPreliminaryRuns(r);setPublicVotes(v);renderPreliminaryChallenges();});
}
async function renderChallengeScoreboard(challengeIndex) {
  const config=getPreliminaryConfig(),challenge=config[challengeIndex],runs=getPreliminaryRuns();
  if(!challenge)return;
  const people=await getContestants(),scores=getPreliminaryScores(),challengeScores=scores[challengeIndex]||{};
  const rows=people.map(person=>({person,values:challengeScores[person.id]||[],average:averageScores(challengeScores[person.id]||[])})).sort((a,b)=>(b.average??-1)-(a.average??-1)||a.person.name.localeCompare(b.person.name));
  const host=document.querySelector('.workspace-panel');
  host.innerHTML='<div class="challenge-scoreboard"><button class="outline-button" id="backToChallenges">← ALL CHALLENGES</button><div class="eyebrow">PRELIMINARY RESULTS • CHALLENGE '+(challengeIndex+1)+'</div><h2>'+escapeHTML(challenge.name)+'</h2><div class="score-award"><span>PRELIMINARY MINOR AWARD</span><strong>'+escapeHTML(awardTitleFor(challenge))+'</strong></div>'+(!runs[challengeIndex]?'<p class="score-instructions">This challenge has not been run yet. Run it from the Preliminary Challenges page.</p>':'<p class="score-instructions">Automatically generated scores from the 15-judge panel. This scoreboard is visible because you opened it.</p><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>COUNTRY</th><th>15 JUDGES</th><th>AVERAGE</th></tr></thead><tbody>'+rows.map((row,index)=>'<tr><td>'+(row.average===null?'—':index+1)+'</td><td>'+escapeHTML(row.person.name)+'</td><td>'+escapeHTML((row.person.country||'').toLocaleUpperCase())+'</td><td><button class="outline-button judge-detail-button" data-person="'+escapeHTML(row.person.id)+'">VIEW SCORES</button></td><td>'+(row.average===null?'—':row.average.toFixed(2))+'</td></tr><tr id="judge-detail-'+escapeHTML(row.person.id)+'" hidden><td colspan="5"><div class="judge-results-grid">'+preliminaryJudges.map((judge,j)=>'<span><b>'+escapeHTML(judge)+'</b><em>'+Number(row.values[j]||0).toFixed(2)+'</em></span>').join('')+'</div></td></tr>').join('')+'</tbody></table></div>')+'</div>';
  document.getElementById('backToChallenges').addEventListener('click',renderPreliminaryChallenges);
  host.querySelectorAll('.judge-detail-button').forEach(button=>button.addEventListener('click',()=>{const row=document.getElementById('judge-detail-'+CSS.escape(button.dataset.person));row.hidden=!row.hidden;}));
}
async function renderOverallPreliminaryScoreboard() {
  const runs=getPreliminaryRuns(),host=document.querySelector('.workspace-panel');
  panelTitle.textContent='PRELIMINARY SCOREBOARD';
  if(!allPreliminaryComplete()){host.innerHTML='<div class="reveal-gate"><span class="eyebrow">SEASON '+getActiveSeason()+'</span><h2>Overall Preliminary Scoreboard</h2><p>Complete all 15 challenges before the overall rankings are available.</p><button class="gold-button" id="goToChallenges">OPEN PRELIMINARY CHALLENGES</button></div>';document.getElementById('goToChallenges').addEventListener('click',()=>showPage('Preliminary Challenges'));return;}
  if(!window.UMOWSeasonStore.get('preliminary_scoreboard_revealed',false)){host.innerHTML='<div class="reveal-gate"><span class="eyebrow">SEASON '+getActiveSeason()+' • RESULTS LOCKED</span><h2>Overall Preliminary Scoreboard</h2><p>The 15-challenge rankings are ready but hidden. Click below when you are ready to view them.</p><button class="gold-button" id="revealPrelimScoreboard">REVEAL SCOREBOARD</button></div>';document.getElementById('revealPrelimScoreboard').addEventListener('click',()=>{window.UMOWSeasonStore.set('preliminary_scoreboard_revealed',true);renderOverallPreliminaryScoreboard();});return;}
  const people=await getContestants(),scores=getPreliminaryScores();
  const rows=people.map(person=>{const averages=Array.from({length:15},(_,i)=>averageScores(scores[i]?.[person.id]||[]));return{person,average:averages.every(x=>x!==null)?averages.reduce((a,b)=>a+b,0)/15:null};}).sort((a,b)=>(b.average??-1)-(a.average??-1));
  host.innerHTML='<div class="challenge-scoreboard"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL PRELIMINARY RANKING</div><h2>Overall Preliminary Scoreboard</h2><p class="score-instructions">Overall average = sum of 15 challenge averages divided by 15. Public votes are not included.</p><div class="scoreboard-search"><label class="field-label" for="overallScoreboardSearch">SEARCH CONTESTANT OR COUNTRY</label><input class="form-input" id="overallScoreboardSearch" type="search" placeholder="Type a contestant name or country…" autocomplete="off"><small id="overallScoreboardSearchStatus" role="status">Showing all '+rows.length+' contestants</small></div><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>COUNTRY</th><th>OVERALL AVERAGE</th></tr></thead><tbody>'+rows.map((row,i)=>'<tr><td>'+(i+1)+'</td><td>'+escapeHTML(row.person.name)+'</td><td>'+escapeHTML((row.person.country||'').toUpperCase())+'</td><td>'+(row.average===null?'—':row.average.toFixed(2))+'</td></tr>').join('')+'</tbody></table></div></div>';
  const search=document.getElementById('overallScoreboardSearch'),tbody=host.querySelector('.score-table tbody'),status=document.getElementById('overallScoreboardSearchStatus');
  search.addEventListener('input',()=>{const query=search.value.trim().toLocaleLowerCase();let visible=0;[...tbody.rows].forEach(row=>{const match=!query||row.cells[1].textContent.toLocaleLowerCase().includes(query)||row.cells[2].textContent.toLocaleLowerCase().includes(query);row.hidden=!match;if(match)visible++;});status.textContent=query?(visible+' matching contestant'+(visible===1?'':'s')+' of '+rows.length):('Showing all '+rows.length+' contestants');});
}
function calculateMinorAwards(people) {
  const scores=getPreliminaryScores(),config=getPreliminaryConfig(),results=[];
  for(let j=0;j<15;j++){
    const candidates=people.map(person=>{const vals=Array.from({length:15},(_,i)=>scores[i]?.[person.id]?.[j]).filter(v=>Number.isFinite(v));return{person,average:vals.length===15?vals.reduce((a,b)=>a+b,0)/15:null,best:vals.length?Math.max(...vals):null};}).filter(x=>x.average!==null);
    candidates.sort((a,b)=>b.average-a.average||b.best-a.best);
    if(candidates.length){const top=candidates[0],winners=candidates.filter(x=>Math.abs(x.average-top.average)<1e-9&&Math.abs(x.best-top.best)<1e-9);results.push({type:'JUDGE',title:'MR. '+preliminaryJudges[j],winners:winners.map(x=>x.person),average:top.average});}
  }
  for(let i=0;i<15;i++){
    const candidates=people.map(person=>({person,average:averageScores(scores[i]?.[person.id]||[])})).filter(x=>x.average!==null).sort((a,b)=>b.average-a.average);
    if(candidates.length){const top=candidates[0],winners=candidates.filter(x=>Math.abs(x.average-top.average)<1e-9);results.push({type:'CHALLENGE',title:awardTitleFor(config[i]),challenge:config[i].name,winners:winners.map(x=>x.person),average:top.average});}
  }
  return results;
}
const majorAwardTitles = [
  'Most Photogenic','Best Face','Mr. Fitness','Mr. Flawless','Best Smile',
  'Most Expressive Eyes','GAP Jeans Ambassador','Calvin Klein Ambassador',
  'Dior Sauvage Ambassador','Prada Ambassador','Best in Couture Fashion',
  'Best in Casual Wear','Best in Sports Wear','Best in Swimsuit',
  'Best in Business Suit','Best in National Costume','Best in Talent',
  'Best in Runway','Best in Advocacy','Best Personality','Mr. Congeniality'
];
function majorAwardResults(){ return window.UMOWSeasonStore.get('major_award_results',null); }
function shuffleList(list){
  const items=[...list];
  for(let i=items.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}
  return items;
}
const season2MajorAwardSpecs = [
  {title:'Mr. Elegance Award',key:'major-22',criteria:[['Sophistication',30],['Poise and Bearing',25],['Grooming',20],['Overall Elegance',25]]},
  {title:'Mr. Charisma Award',key:'major-23',criteria:[['Personality',30],['Stage Presence',30],['Audience Connection',20],['Confidence',20]]},
  {title:'Global Icon Award',key:'major-24',criteria:[['International Appeal',30],['Leadership Potential',25],['Communication',25],['Ambassador Potential',20]]},
  {title:'Mr. Distinction Award',key:'major-25',criteria:[['Uniqueness',30],['Individuality',25],['Overall Presentation',25],['Memorable Impact',20]]},
  {title:"People's Style Icon",key:'major-26',criteria:[['Fashion Sense',30],['Styling',25],['Fashion Versatility',20],['Personal Style',25]]}
];
function scoreSeason2MajorAwards(people,season){
  return season2MajorAwardSpecs.map((award,awardIndex)=>{
    const ranking=people.map(person=>{
      const judgeScores=preliminaryJudges.map((_,judgeIndex)=>{
        const criterionScores=award.criteria.map((criterion,criterionIndex)=>({
          criterion:criterion[0],weight:criterion[1],
          score:scoreFor(season,person.id,30+awardIndex*4+criterionIndex,judgeIndex)
        }));
        const weighted=criterionScores.reduce((sum,item)=>sum+item.score*item.weight/100,0);
        return {judge:preliminaryJudges[judgeIndex],criteria:criterionScores,score:Number(weighted.toFixed(2))};
      });
      const average=Number((judgeScores.reduce((sum,item)=>sum+item.score,0)/judgeScores.length).toFixed(2));
      return {person,average,judgeScores};
    }).sort((a,b)=>b.average-a.average||a.person.name.localeCompare(b.person.name));
    const winner=ranking[0];
    return {key:award.key,title:award.title,contestantId:winner.person.id,average:winner.average,judgeCount:15,criteria:award.criteria.map(([name,weight])=>({name,weight})),judgeScores:winner.judgeScores,eligibleCount:people.length};
  });
}
async function generateMajorAwards(){
  const people=await getContestants();
  const season=getActiveSeason();
  const hasFiveAdditionalAwards=season===2||season===3;
  const total=hasFiveAdditionalAwards?26:21;
  if(people.length<2){alert('At least two registered contestants are required to generate the Major Awards and simulate Mr. Congeniality voting.');return;}
  if(majorAwardResults()&&!confirm('Major Awards have already been generated. Regenerate all '+total+' recipients? This will replace the current recipients and their award-specific photos.'))return;
  const entries=majorAwardTitles.slice(0,20).map((title,index)=>{
    const winner=shuffleList(people)[0];
    return {key:'major-'+String(index+1).padStart(2,'0'),title,contestantId:winner.id};
  });
  const tally=Object.fromEntries(people.map(person=>[person.id,0]));
  const ballots=people.map(voter=>{
    const eligible=people.filter(person=>person.id!==voter.id);
    const chosen=pick(eligible);
    tally[chosen.id]=(tally[chosen.id]||0)+1;
    return {voterId:voter.id,choiceId:chosen.id};
  });
  const high=Math.max(...Object.values(tally));
  const congeniality=people.filter(person=>tally[person.id]===high);
  const congenialityWinner=pick(congeniality);
  entries.push({key:'major-21',title:'Mr. Congeniality',contestantId:congenialityWinner.id});
  if(hasFiveAdditionalAwards) entries.push(...scoreSeason2MajorAwards(people,season));
  window.UMOWSeasonStore.set('major_award_results',{entries,votes:ballots,tally,generatedAt:Date.now(),season2Awards:hasFiveAdditionalAwards?{eligibleCount:people.length,judgeCount:15,scoring:'15 simulated judges; each award uses its own weighted criteria; scores are independent of all competition qualification and final results.'}:null});
  window.UMOWSeasonStore.set('major_awards_revealed',false);
  window.UMOWSeasonStore.set(ceremonyStateKey('Major'),{started:false,index:0,revealed:false,complete:false});
  renderAwardsGallery('Major');
}
async function awardPhotoRequest(mode,operation){
  const db=await openContestantDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('majorAwardPhotos',mode),store=tx.objectStore('majorAwardPhotos');
    let request;
    try{request=operation(store);}catch(error){db.close();reject(error);return;}
    tx.oncomplete=()=>{db.close();resolve(request?.result);};
    tx.onerror=()=>{db.close();reject(tx.error);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  });
}
function majorPhotoId(entry){return getActiveSeason()+'|'+entry.key+'|'+entry.contestantId;}
async function getMajorAwardPhoto(entry){return awardPhotoRequest('readonly',store=>store.get(majorPhotoId(entry)));}
async function saveMajorAwardPhoto(entry,file){
  const record = {id:majorPhotoId(entry),season:getActiveSeason(),awardKey:entry.key,contestantId:entry.contestantId,photo:file,updatedAt:Date.now()};
  const result = await awardPhotoRequest('readwrite',store=>store.put(record));
  window.UMOWCloudSync?.queueRecord(record.season, 'indexeddb_majorAwardPhotos', record.id, record).catch(error => console.warn('UMW sync queue:', error));
  return result;
}

const fashionHouses = ['HERMÈS','BALENCIAGA','GUCCI','DIOR','LOUIS VUITTON','CHANEL'];
const fashionHouseRevealOrder = ['CHANEL','LOUIS VUITTON','DIOR','GUCCI','BALENCIAGA','HERMÈS'];
function getFashionHouseAwardees(){return window.UMOWSeasonStore.get('fashion_house_awardees',null);}
function fashionHousePhotoId(house,contestantId){return getActiveSeason()+'|'+house+'|'+contestantId;}
async function fashionHousePhotoRequest(mode,operation){
 const db=await openContestantDB();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('fashionHousePhotos',mode),store=tx.objectStore('fashionHousePhotos');
  let request;
  try{request=operation(store);}catch(error){db.close();reject(error);return;}
  tx.oncomplete=()=>{db.close();resolve(request?.result);};
  tx.onerror=()=>{db.close();reject(tx.error);};
  tx.onabort=()=>{db.close();reject(tx.error);};
 });
}
async function getFashionHousePhoto(house,contestantId){return fashionHousePhotoRequest('readonly',store=>store.get(fashionHousePhotoId(house,contestantId)));}
async function saveFashionHousePhoto(house,contestantId,file){
 const record={id:fashionHousePhotoId(house,contestantId),season:getActiveSeason(),house,contestantId,photo:file,updatedAt:Date.now()};
 const result=await fashionHousePhotoRequest('readwrite',store=>store.put(record));
 window.UMOWCloudSync?.queueRecord(record.season,'indexeddb_fashionHousePhotos',record.id,record).catch(error=>console.warn('UMW sync queue:',error));
 return result;
}
async function generateFashionHouseAwardees(){
 const people=await getContestants();
 if(people.length<12){alert('At least 12 contestants are required to select the 12 unique Fashion Forward Awardees.');return;}
 if(getFashionHouseAwardees()){alert('Fashion House Awardees have already been selected for this season.');return;}
 const selected=shuffleList(people).slice(0,12);
 const assignments=fashionHouses.flatMap((house,index)=>selected.slice(index*2,index*2+2).map(person=>({house,contestantId:person.id})));
 window.UMOWSeasonStore.set('fashion_house_awardees',{assignments,generatedAt:Date.now(),eligibleCount:people.length});
 window.UMOWSeasonStore.set('fashion_house_announcement_progress',{started:false,index:0,revealed:false,complete:false});
 renderAwardsGallery('Fashion Forward Awardees');
}
async function renderFashionHouseGallery(host,tabMarkup){
 const awardees=getFashionHouseAwardees();
 if(!awardees){
  host.innerHTML='<div class="award-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • FASHION HOUSE RECOGNITION</div>'+tabMarkup+'<div class="reveal-gate"><h2>Fashion Forward Awardees</h2><p>Select 12 unique contestants from this season’s roster: two representatives for each of the six international fashion houses. Selection is randomized once and saved for this season.</p><button class="gold-button" id="generateFashionHouseAwardees">SELECT 12 AWARDEES</button></div></div>';
  bindAwardTabs();document.getElementById('generateFashionHouseAwardees').addEventListener('click',generateFashionHouseAwardees);return;
 }
 const people=await getContestants(),byId=new Map(people.map(person=>[person.id,person]));
 const sequence=fashionHouseRevealOrder.flatMap(house=>awardees.assignments.filter(item=>item.house===house).map(item=>({house,person:byId.get(item.contestantId)}))).filter(row=>row.person);
 const progress=window.UMOWSeasonStore.get('fashion_house_announcement_progress',{started:false,index:0,revealed:false,complete:false});
 const revealedCount=progress.complete?sequence.length:Math.min(sequence.length,Math.max(0,Number(progress.index)||0)+(progress.revealed?1:0));
 const revealedIds=new Set(sequence.slice(0,revealedCount).map(row=>row.person.id));
 const groups=fashionHouses.map(house=>({house,entries:awardees.assignments.filter(item=>item.house===house)}));
 const groupMarkup=await Promise.all(groups.map(async group=>{
  const cards=await Promise.all(group.entries.map(async entry=>{
   const person=byId.get(entry.contestantId),isRevealed=!!person&&revealedIds.has(person.id);
   if(!isRevealed)return '<article class="fashion-house-card fashion-house-sealed"><div class="fashion-house-photo"><span class="fashion-house-photo-placeholder">♛<br>AWARDEE SEALED</span></div><div class="fashion-house-identity"><strong>AWARDEE IDENTITY HIDDEN</strong><small>REVEALED DURING ANNOUNCEMENT</small></div></article>';
   const saved=await getFashionHousePhoto(group.house,entry.contestantId),blob=saved?.photo||person.photo;
   const photo=blob?'<img src="'+photoURL(blob)+'" alt="'+escapeHTML(person.name)+'">':'<span class="special-photo-missing">PHOTO NOT AVAILABLE</span>';
   return '<article class="fashion-house-card fashion-house-revealed"><button type="button" class="fashion-house-photo fashion-house-photo-view" data-fashion-photo-view aria-label="View full photo of '+escapeHTML(person.name)+'">'+photo+'</button><div class="fashion-house-identity"><strong>'+escapeHTML(person.name)+'</strong><small>'+escapeHTML((person.country||'').toUpperCase())+'</small><label class="major-photo-upload">UPLOAD / CHANGE PHOTO<input type="file" accept="image/*" data-fashion-house-photo="'+escapeHTML(group.house)+'" data-contestant-id="'+escapeHTML(entry.contestantId)+'"></label></div></article>';
  }));
  const revealedInGroup=group.entries.filter(entry=>revealedIds.has(entry.contestantId)).length;
  return '<section class="fashion-house-group"><header class="fashion-house-banner"><span>2 SELECTED REPRESENTATIVES • '+revealedInGroup+' REVEALED</span><h3>'+escapeHTML(group.house)+'</h3></header><div class="fashion-house-pair">'+cards.join('')+'</div></section>';
 }));
 const heading=revealedCount===sequence.length?'REVEALED':revealedCount?'PARTIALLY REVEALED':'SEALED';
 const description=revealedCount===sequence.length?'All 12 Fashion Forward Awardees have been announced. Their names and portraits are now permanently displayed in this gallery.':revealedCount?'Revealed awardees appear here automatically as the Fashion Houses Announcement progresses. The remaining identities stay concealed until their individual reveal.':'The 12 awardees have been selected and locked. Their names and portraits stay concealed until each is individually revealed in the Fashion Houses Announcement, beginning with CHANEL.';
 host.innerHTML='<div class="award-gallery fashion-house-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • FASHION HOUSE RECOGNITION</div>'+tabMarkup+'<h2>Fashion Forward Awardees — '+heading+'</h2><p class="score-instructions">'+description+'</p><div class="fashion-house-groups">'+groupMarkup.join('')+'</div><div class="reveal-gate"><p class="ceremony-count">'+revealedCount+' OF 12 AWARDEES REVEALED • 6 FASHION HOUSES</p><button class="gold-button" id="openFashionHouseReveal">'+(revealedCount===sequence.length?'VIEW ANNOUNCEMENT':'CONTINUE FASHION HOUSES ANNOUNCEMENT')+'</button></div><div class="fashion-house-lightbox" id="fashionHouseLightbox" hidden><button type="button" id="closeFashionHouseLightbox">CLOSE ✕</button><img id="fashionHousePhotoLarge" alt="Full-size Fashion Forward awardee portrait"><p id="fashionHousePhotoCaption"></p></div></div>';
 bindAwardTabs();
 const fashionLightbox=document.getElementById('fashionHouseLightbox');
 const closeFashionLightbox=()=>{fashionLightbox.hidden=true;document.getElementById('fashionHousePhotoLarge').src='';};
 document.getElementById('closeFashionHouseLightbox').addEventListener('click',closeFashionLightbox);
 host.querySelectorAll('[data-fashion-photo-view]').forEach(button=>button.addEventListener('click',()=>{
  const image=button.querySelector('img');if(!image)return;
  const card=button.closest('.fashion-house-card'),name=card?.querySelector('.fashion-house-identity strong')?.textContent||'Fashion Forward Awardee',country=card?.querySelector('.fashion-house-identity small')?.textContent||'';
  document.getElementById('fashionHousePhotoLarge').src=image.src;
  document.getElementById('fashionHousePhotoCaption').textContent=name+(country?' • '+country:'');
  fashionLightbox.hidden=false;
 }));
 host.querySelectorAll('input[data-fashion-house-photo]').forEach(input=>{
  input.addEventListener('change',async event=>{
   const file=event.target.files?.[0];if(!file)return;
   if(!file.type.startsWith('image/')){alert('Please select an image file.');return;}
   try{await saveFashionHousePhoto(input.dataset.fashionHousePhoto,input.dataset.contestantId,file);await renderAwardsGallery('Fashion Forward Awardees');}
   catch(error){console.error('Fashion House photo upload failed:',error);alert('The photo could not be saved. Please try again.');}
  });
 });
 document.getElementById('openFashionHouseReveal').addEventListener('click',()=>showPage('Fashion Houses Announcement'));
}
async function renderFashionHouseAnnouncement(){
 const host=document.querySelector('.workspace-panel');panelTitle.textContent='FASHION HOUSES ANNOUNCEMENT';
 if(getActiveSeason()<3){host.innerHTML='<div class="reveal-gate"><h2>Fashion Houses Announcement</h2><p>This recognition begins in Season 3 and does not change previous seasons.</p></div>';return;}
 const awardees=getFashionHouseAwardees();
 if(!awardees){host.innerHTML='<div class="reveal-gate"><h2>Fashion Forward Awardees</h2><p>Select the 12 awardees in Awards Gallery before beginning the announcement.</p><button class="gold-button" id="openFashionHouseGallery">OPEN AWARDS GALLERY</button></div>';document.getElementById('openFashionHouseGallery').addEventListener('click',()=>showPage('Awards Gallery'));return;}
 const people=await getContestants(),byId=new Map(people.map(person=>[person.id,person]));
 const sequence=fashionHouseRevealOrder.flatMap(house=>awardees.assignments.filter(item=>item.house===house).map(item=>({house,person:byId.get(item.contestantId)}))).filter(row=>row.person);
 const stateKey='fashion_house_announcement_progress';let state=window.UMOWSeasonStore.get(stateKey,{started:false,index:0,revealed:false,complete:false});
 const majorState=window.UMOWSeasonStore.get(ceremonyStateKey('Major'),{});
 if(!majorState.complete){host.innerHTML='<div class="reveal-gate"><h2>Fashion Houses Announcement</h2><p>Present this segment after the Major Awards Ceremony and before the Top 35 / 36 announcement.</p><button class="outline-button" id="openMajorAwardsCeremony">OPEN MAJOR AWARDS</button></div>';document.getElementById('openMajorAwardsCeremony').addEventListener('click',()=>showPage('Major Awards Announcement'));return;}
 if(!state.started){host.innerHTML='<div class="award-ceremony fashion-house-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • 12 FASHION FORWARD AWARDEES</div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><h2>FASHION HOUSE AMBASSADORS</h2><p>Six international fashion houses will each welcome two unique representatives. The reveal begins with CHANEL.</p><div class="ceremony-count">12 INDIVIDUAL AWARDEE REVEALS</div><button class="gold-button" id="startFashionHouseReveal">BEGIN THE REVEAL</button></section></div>';document.getElementById('startFashionHouseReveal').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false});renderFashionHouseAnnouncement();});return;}
 if(state.complete||state.index>=sequence.length){host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage ceremony-finished"><span class="ceremony-crown">♛</span><h2>FASHION HOUSE AWARDEES</h2><p>All 12 Fashion Forward Awardees have been announced.</p><button class="outline-button" id="restartFashionHouseReveal">REPLAY ANNOUNCEMENT</button></section></div>';document.getElementById('restartFashionHouseReveal').addEventListener('click',()=>{if(confirm('Replay the 12 Fashion House Awardee reveals? The selected contestants and photos will remain unchanged.')){window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false});renderFashionHouseAnnouncement();}});return;}
 const current=sequence[state.index],saved=await getFashionHousePhoto(current.house,current.person.id),blob=saved?.photo||current.person.photo;
 const photo=blob?'<img src="'+photoURL(blob)+'" alt="'+escapeHTML(current.person.name)+'">':'<span class="special-photo-missing">PHOTO NOT AVAILABLE</span>';
 host.innerHTML='<div class="award-ceremony fashion-house-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • FASHION HOUSE RECOGNITION</div><div class="ceremony-progress"><span style="width:'+Math.round(state.index/sequence.length*100)+'%"></span></div><section class="ceremony-stage"><span class="ceremony-kicker">FASHION FORWARD AWARDEE '+(state.index+1)+' OF '+sequence.length+'</span><h2>'+escapeHTML(current.house)+'</h2><div class="fashion-house-reveal-photo">'+(state.revealed?photo:'<span class="ceremony-crown">♛</span><p>THE AWARDEE WILL BE REVEALED</p>')+'</div>'+(state.revealed?'<h3 class="fashion-house-reveal-name">'+escapeHTML(current.person.name)+'</h3><p>'+escapeHTML((current.person.country||'').toUpperCase())+'</p><button class="gold-button" id="nextFashionHouseReveal">'+(state.index===sequence.length-1?'FINISH ANNOUNCEMENT':'NEXT AWARDEE')+'</button>':'<button class="gold-button" id="revealFashionHouseAwardee">REVEAL AWARDEE</button>')+'</section></div>';
 if(state.revealed){document.getElementById('nextFashionHouseReveal').addEventListener('click',()=>{const next=state.index+1;window.UMOWSeasonStore.set(stateKey,{started:true,index:next,revealed:false,complete:next>=sequence.length});renderFashionHouseAnnouncement();});}
 else document.getElementById('revealFashionHouseAwardee').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{...state,revealed:true});renderFashionHouseAnnouncement();});
}

async function renderAwardsGallery(activeTab='Minor') {
  const host=document.querySelector('.workspace-panel');
  panelTitle.textContent='AWARDS GALLERY';
  const tabs=['Minor','Major','Special',...(getActiveSeason()>=3?['Fashion Forward Awardees']:[])];
  const tabMarkup='<div class="award-gallery-tabs" role="tablist">'+tabs.map(tab=>'<button class="award-gallery-tab '+(tab===activeTab?'active':'')+'" data-award-tab="'+tab+'" role="tab" aria-selected="'+(tab===activeTab?'true':'false')+'">'+(tab==='Fashion Forward Awardees'?tab:tab+' Awards')+'</button>').join('')+'</div>';
  if(activeTab==='Fashion Forward Awardees'){
    if(getActiveSeason()<3){host.innerHTML='<div class="reveal-gate"><h2>Fashion Forward Awardees</h2><p>This feature begins in Season 3.</p></div>';return;}
    await renderFashionHouseGallery(host,tabMarkup);return;
  }
  if(activeTab==='Minor'){
    if(!allPreliminaryComplete()){
      host.innerHTML='<div class="award-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • AWARDS ARCHIVE</div>'+tabMarkup+'<div class="reveal-gate"><h2>Preliminary Minor Awards</h2><p>Complete all 15 challenges before the preliminary awardees can be determined.</p><button class="gold-button" id="goToChallenges">OPEN PRELIMINARY CHALLENGES</button></div></div>';
      bindAwardTabs();document.getElementById('goToChallenges').addEventListener('click',()=>showPage('Preliminary Challenges'));return;
    }
    if(!window.UMOWSeasonStore.get('preliminary_awards_revealed',false)){
      host.innerHTML='<div class="award-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • AWARDS ARCHIVE</div>'+tabMarkup+'<div class="reveal-gate"><h2>Preliminary Minor Awards</h2><p>All preliminary awardees have been calculated. Their names and portraits remain hidden until you choose to reveal them.</p><button class="gold-button" id="revealPrelimAwards">REVEAL MINOR AWARDS</button></div></div>';
      bindAwardTabs();document.getElementById('revealPrelimAwards').addEventListener('click',()=>{window.UMOWSeasonStore.set('preliminary_awards_revealed',true);renderAwardsGallery('Minor');});return;
    }
    const people=await getContestants(),awards=calculateMinorAwards(people);
    const peopleById=new Map(people.map(person=>[person.id,person]));
    const cards=awards.flatMap(award=>award.winners.map(person=>({award,person:peopleById.get(person.id)||person})));
    host.innerHTML='<div class="award-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • AWARDS ARCHIVE</div>'+tabMarkup+'<h2>Minor Awards Gallery</h2><p class="score-instructions">Each award recipient has an individual portrait entry. Original registration portraits are used.</p><div class="minor-award-grid">'+cards.map(({award,person})=>'<article class="award-recipient-card"><div class="award-recipient-photo" data-minor-photo="'+escapeHTML(person.id)+'"></div><div class="award-recipient-copy"><span>'+escapeHTML(award.type==='JUDGE'?'JUDGE-SPONSORED AWARD':'CHALLENGE AWARD')+'</span><h3>'+escapeHTML(award.title)+'</h3><strong>'+escapeHTML(person.name)+'</strong><small>'+escapeHTML((person.country||'').toUpperCase())+'</small></div></article>').join('')+'</div></div>';
    bindAwardTabs();
    for(const person of people){const nodes=host.querySelectorAll('[data-minor-photo="'+CSS.escape(person.id)+'"]');if(person.photo){for(const node of nodes){const img=document.createElement('img');img.alt=person.name;img.src=photoURL(person.photo);node.replaceChildren(img);}}}
    return;
  }
  if(activeTab==='Major'){
    let results=majorAwardResults();
    // Preserve existing Season 3 recipients, ballots, tallies, and uploaded photos.
    // Add only the five missing award entries using their stable major-22..major-26 keys.
    if(results && getActiveSeason()===3){
      const existingKeys=new Set((results.entries||[]).map(entry=>entry.key));
      const missingAwards=scoreSeason2MajorAwards(await getContestants(),3).filter(entry=>!existingKeys.has(entry.key));
      if(missingAwards.length){
        results={...results,entries:[...(results.entries||[]),...missingAwards],season2Awards:{eligibleCount:(await getContestants()).length,judgeCount:15,scoring:'15 simulated judges; each award uses its own weighted criteria; scores are independent of all competition qualification and final results.'}};
        window.UMOWSeasonStore.set('major_award_results',results);
      }
    }
    if(!results){
      host.innerHTML='<div class="award-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • AWARDS ARCHIVE</div>'+tabMarkup+'<div class="reveal-gate"><h2>'+(getActiveSeason()>=2?'26':'21')+' Major Awards</h2><p>Generate exactly one recipient for each of the '+(getActiveSeason()>=2?'26':'21')+' categories. Mr. Congeniality will be selected through a simulated ballot in which every contestant votes once for another contestant.</p><button class="gold-button" id="generateMajorAwards">GENERATE '+(getActiveSeason()>=2?'26':'21')+' MAJOR AWARDEES</button></div></div>';
      bindAwardTabs();document.getElementById('generateMajorAwards').addEventListener('click',generateMajorAwards);return;
    }
    if(!window.UMOWSeasonStore.get('major_awards_revealed',false)){
      host.innerHTML='<div class="award-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • AWARDS ARCHIVE</div>'+tabMarkup+'<div class="reveal-gate"><span class="eyebrow">'+(getActiveSeason()>=2?'26':'21')+' RECIPIENTS SELECTED</span><h2>Major Awards — SEALED</h2><p>Generation is complete. Recipient names and portraits are concealed here and will appear individually only during the Major Awards Announcement.</p><p class="ceremony-count">IDENTITIES LOCKED • '+(getActiveSeason()>=2?'26':'21')+' AWARDS</p><button class="gold-button" id="openMajorCeremony">OPEN MAJOR AWARDS ANNOUNCEMENT</button><button class="outline-button" id="regenerateMajorAwards">REGENERATE RECIPIENTS</button></div></div>';
      bindAwardTabs();
      document.getElementById('openMajorCeremony').addEventListener('click',()=>showPage('Major Awards Announcement'));
      document.getElementById('regenerateMajorAwards').addEventListener('click',()=>{if(confirm('Regenerate all recipients? This replaces the current recipients.')){window.UMOWSeasonStore.remove('major_award_results');generateMajorAwards();}});
      return;
    }
    const people=await getContestants(),byId=new Map(people.map(person=>[person.id,person]));
    const entries=results.entries.filter(entry=>byId.has(entry.contestantId));
    const ballots=Array.isArray(results.votes)?results.votes:[];
    const voteRows=Object.entries(results.tally||{}).map(([id,count])=>({person:byId.get(id),count:Number(count)||0})).filter(x=>x.person).sort((x,y)=>y.count-x.count||x.person.name.localeCompare(y.person.name));
    const official=entries.find(entry=>entry.key==='major-21'),winner=official?byId.get(official.contestantId):null;
    host.innerHTML='<div class="award-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • '+(getActiveSeason()>=2?'26':'21')+' OFFICIAL RECIPIENTS</div>'+tabMarkup+'<h2>Major Awards Gallery</h2><p class="score-instructions">Tap any portrait to view it larger. Each award entry keeps its own uploaded photo.</p><button class="outline-button" id="showCongenialityVotes">VIEW CONGENIALITY VOTES</button><section class="congeniality-votes" id="congenialityVotes" hidden><h2>Mr. Congeniality Voting Results</h2><p class="score-instructions">Official winner: <strong>'+escapeHTML(winner?.name||'Unavailable')+'</strong> · '+escapeHTML((winner?.country||'').toUpperCase())+'. Saved ballots only — no new votes have been generated.</p><h3>Vote Ranking</h3><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>COUNTRY</th><th>VOTES</th></tr></thead><tbody>'+voteRows.map((x,i)=>'<tr><td>'+(i+1)+'</td><td>'+escapeHTML(x.person.name)+'</td><td>'+escapeHTML((x.person.country||'').toUpperCase())+'</td><td>'+x.count+'</td></tr>').join('')+'</tbody></table></div><h3>Individual Ballots</h3><div class="score-table-wrap"><table class="score-table"><thead><tr><th>VOTER</th><th>VOTED FOR</th></tr></thead><tbody>'+ballots.map(b=>{const v=byId.get(b.voterId),p=byId.get(b.choiceId);return v&&p?'<tr><td>'+escapeHTML(v.name)+' ('+escapeHTML(v.country||'')+')</td><td>'+escapeHTML(p.name)+' ('+escapeHTML(p.country||'')+')</td></tr>':'';}).join('')+'</tbody></table></div></section><div class="major-award-grid">'+entries.map(entry=>{const person=byId.get(entry.contestantId);return '<article class="major-award-card"><button type="button" class="major-award-photo major-photo-view" id="majorPhoto-'+escapeHTML(entry.key)+'" aria-label="Enlarge '+escapeHTML(entry.title)+'"><span>AWARD PORTRAIT</span></button><div class="major-award-copy"><span>MAJOR AWARD RECIPIENT</span><h3>'+escapeHTML(entry.title)+'</h3><strong>'+escapeHTML(person.name)+'</strong><small>'+escapeHTML((person.country||'').toUpperCase())+'</small><label class="major-photo-upload">UPLOAD / REPLACE PHOTO<input type="file" accept="image/*" data-major-upload="'+escapeHTML(entry.key)+'"></label></div></article>';}).join('')+'</div><div class="major-photo-lightbox" id="majorPhotoLightbox" hidden><button type="button" id="closeMajorPhoto">CLOSE ✕</button><img id="majorPhotoLarge" alt="Award portrait enlarged"><p id="majorPhotoCaption"></p></div></div>';
    bindAwardTabs();
    document.getElementById('showCongenialityVotes').addEventListener('click',()=>{const panel=document.getElementById('congenialityVotes');panel.hidden=!panel.hidden;document.getElementById('showCongenialityVotes').textContent=panel.hidden?'VIEW CONGENIALITY VOTES':'HIDE CONGENIALITY VOTES';});
    document.getElementById('closeMajorPhoto').addEventListener('click',()=>document.getElementById('majorPhotoLightbox').hidden=true);
    for(const entry of entries){
      const person=byId.get(entry.contestantId),node=document.getElementById('majorPhoto-'+entry.key),saved=await getMajorAwardPhoto(entry),blob=saved?.photo||person.photo;
      if(node&&blob){const img=document.createElement('img');img.alt=person.name+' — '+entry.title;img.src=photoURL(blob);node.replaceChildren(img);node.dataset.image=img.src;node.dataset.caption=entry.title+' — '+person.name;}
      node?.addEventListener('click',()=>{if(!node.dataset.image)return;document.getElementById('majorPhotoLarge').src=node.dataset.image;document.getElementById('majorPhotoCaption').textContent=node.dataset.caption||'';document.getElementById('majorPhotoLightbox').hidden=false;});
      const input=host.querySelector('[data-major-upload="'+CSS.escape(entry.key)+'"]');
      input?.addEventListener('change',async event=>{const file=event.target.files?.[0];if(!file)return;if(!file.type.startsWith('image/')){alert('Please select an image file.');event.target.value='';return;}try{await saveMajorAwardPhoto(entry,file);const img=document.createElement('img');img.alt=person.name+' — '+entry.title;img.src=photoURL(file);node.replaceChildren(img);node.dataset.image=img.src;node.dataset.caption=entry.title+' — '+person.name;}catch(error){console.error(error);alert('Could not save this award photo in browser storage.');}});
    }
    return;
  }
  const people=await getContestants(),byId=new Map(people.map(person=>[person.id,person]));
  const votes=getPublicVotes(),voteWinner=people.map(person=>({person,votes:Number(votes[person.id]||0)})).sort((a,b)=>b.votes-a.votes||a.person.name.localeCompare(b.person.name))[0];
  const swimScores=window.UMOWSeasonStore.get('swimwear_final_scores',{}),swimWinner=Object.values(swimScores).filter(row=>row&&Number.isFinite(Number(row.average))).sort((a,b)=>Number(b.average)-Number(a.average))[0];
  const formalIds=window.UMOWSeasonStore.get('formal_finalist_ids',[]),formalScores=window.UMOWSeasonStore.get('formal_final_scores',{});
  const formalWinner=formalIds.map(id=>formalScores[id]).filter(row=>row&&Number.isFinite(Number(row.average))).sort((a,b)=>Number(b.average)-Number(a.average))[0];
  const grandFinalists=await getGrandFinalists(),directorWinners=grandFinalists.length===grandFinalistCount()?getDirectorChoiceWinner(grandFinalists):[];
  const getPerson=id=>byId.get(id);
  const entries=[];
  if(voteWinner&&voteWinner.votes>0&&window.UMOWSeasonStore.get('peoples_choice_announcement_progress',{}).complete){
    entries.push({title:"PEOPLE'S CHOICE AWARDEE",person:voteWinner.person,photo:voteWinner.person.photo,photoKind:'blob'});
  }
  if(directorWinners.length&&window.UMOWSeasonStore.get('director_choice_award_progress',{}).complete){
    for(const winner of directorWinners){const photo=await getFormalPhoto(winner.id);entries.push({title:"DIRECTOR'S CHOICE",person:winner.person,photo:photo?.dataUrl||winner.person.photo,photoKind:photo?.dataUrl?'url':'blob'});}
  }
  if(swimWinner){
    const person=getPerson(swimWinner.contestantId);if(person){const photo=await getSwimwearPhoto(person.id);entries.push({title:'SWIMWEAR EXCELLENCE',person,photo:photo?.dataUrl||person.photo,photoKind:photo?.dataUrl?'url':'blob'});}
  }
  if(formalWinner){
    const person=getPerson(formalWinner.contestantId);if(person){const photo=await getFormalPhoto(person.id);entries.push({title:'FORMAL EXCELLENCE',person,photo:photo?.dataUrl||person.photo,photoKind:photo?.dataUrl?'url':'blob'});}
  }
  const requiredTitles=["PEOPLE'S CHOICE AWARDEE","DIRECTOR'S CHOICE","SWIMWEAR EXCELLENCE","FORMAL EXCELLENCE"];
  const missing=requiredTitles.filter(title=>!entries.some(entry=>entry.title===title));
  host.innerHTML='<div class="award-gallery special-awards-gallery"><div class="eyebrow">SEASON '+getActiveSeason()+' • GRAND FINALS RECOGNITION</div>'+tabMarkup+'<h2>Special Awards Gallery</h2><p class="score-instructions">Four distinguished recognitions celebrating the audience favorite and excellence across the three final competitions.</p>'+(missing.length?'<div class="reveal-gate"><h3>'+(entries.length?'Some Special Awards are still pending':'Special Awards are not ready yet')+'</h3><p>'+(entries.length?'The completed awardees are shown below. Still pending: ':'Complete the required announcement and scoring stages to archive the awardees. Still pending: ')+missing.map(escapeHTML).join(' • ')+'.</p></div>':'')+(entries.length?'<div class="special-award-grid">'+entries.map((entry,index)=>'<article class="special-award-card"><button type="button" class="special-award-photo" data-special-photo="'+index+'" aria-label="Enlarge '+escapeHTML(entry.title)+' portrait">'+(entry.photo?'<img src="'+(entry.photoKind==='url'?entry.photo:photoURL(entry.photo))+'" alt="'+escapeHTML(entry.person.name)+'">':'<span class="special-photo-missing">PHOTO UNAVAILABLE</span>')+'</button><div class="special-award-copy"><span class="special-award-label">SPECIAL RECOGNITION</span><h3>'+escapeHTML(entry.title)+'</h3><strong>'+escapeHTML(entry.person.name)+'</strong><small>'+escapeHTML((entry.person.country||'').toUpperCase())+'</small></div></article>').join('')+'</div>':'')+'<div class="special-award-lightbox" id="specialAwardLightbox" hidden><button type="button" id="closeSpecialAwardLightbox">CLOSE ✕</button><img id="specialAwardLarge" alt="Enlarged special award portrait"><p id="specialAwardCaption"></p></div></div>';
  bindAwardTabs();
  if(!missing.length){
    const lightbox=document.getElementById('specialAwardLightbox');
    document.getElementById('closeSpecialAwardLightbox').addEventListener('click',()=>{lightbox.hidden=true;document.getElementById('specialAwardLarge').src='';});
    host.querySelectorAll('[data-special-photo]').forEach(button=>button.addEventListener('click',()=>{const entry=entries[Number(button.dataset.specialPhoto)],src=entry.photoKind==='url'?entry.photo:photoURL(entry.photo);document.getElementById('specialAwardLarge').src=src;document.getElementById('specialAwardCaption').textContent=entry.title+' — '+entry.person.name+' • '+(entry.person.country||'').toUpperCase();lightbox.hidden=false;}));
  }
}
function ceremonyStateKey(kind){return kind.toLowerCase()+'_ceremony_progress';}
async function getCeremonyAwards(kind){
  if(kind==='Major'){
    const results=majorAwardResults();
    if(!results)return null;
    const people=await getContestants(),byId=new Map(people.map(person=>[person.id,person]));
    return results.entries.map(entry=>({title:entry.title,recipients:[byId.get(entry.contestantId)].filter(Boolean)})).filter(item=>item.recipients.length);
  }
  if(!allPreliminaryComplete())return null;
  const people=await getContestants();
  // Flatten every awardee into an individual ceremony entry. A contestant who wins
  // multiple categories is intentionally repeated once for each separate award.
  return calculateMinorAwards(people).flatMap(award=>award.winners.map(person=>({
    title:award.title,
    recipients:[people.find(candidate=>candidate.id===person.id)||person],
    awardType:award.type,
    challenge:award.challenge||null,
    average:award.average
  })));
}
async function renderAwardCeremony(kind){
  const host=document.querySelector('.workspace-panel'),isMajor=kind==='Major';
  const pageName=isMajor?'Major Awards Announcement':'Minor Awards Announcement';
  panelTitle.textContent=kind.toUpperCase()+' AWARDS CEREMONY';
  const awards=await getCeremonyAwards(kind);
  const stateKey=ceremonyStateKey(kind);
  let state=window.UMOWSeasonStore.get(stateKey,null);
  const label=isMajor?(getActiveSeason()===2?'26 Major Awards':'21 Major Awards'):'Preliminary Minor Awards';
  if(!awards){
    host.innerHTML='<div class="award-ceremony"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL AWARDING</div><div class="ceremony-stage"><span class="ceremony-kicker">THE AWARDING CEREMONY</span><h2>'+label+'</h2><p>'+(isMajor?'Generate the 21 Major Awards recipients in Awards Gallery before starting this ceremony.':'Complete all 15 preliminary challenges before the Minor Awards ceremony can begin.')+'</p><button class="gold-button" id="ceremonyPrerequisite">'+(isMajor?'OPEN MAJOR AWARDS GALLERY':'OPEN PRELIMINARY CHALLENGES')+'</button></div></div>';
    document.getElementById('ceremonyPrerequisite').addEventListener('click',()=>showPage(isMajor?'Awards Gallery':'Preliminary Challenges'));
    return;
  }
  if(!state||!state.started){
    host.innerHTML='<div class="award-ceremony"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL AWARDING</div><div class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE AWARDING CEREMONY</span><h2>'+label+'</h2><p>Present each award title first, then reveal the recipient using the original registration portrait. Your progress will be saved automatically.</p><div class="ceremony-count">'+awards.length+' AWARD CATEGORIES</div><button class="gold-button" id="startAwardCeremony">START '+kind.toUpperCase()+' AWARDS CEREMONY</button></div></div>';
    document.getElementById('startAwardCeremony').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false});renderAwardCeremony(kind);});
    return;
  }
  if(state.complete||state.index>=awards.length){
    host.innerHTML='<div class="award-ceremony"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL AWARDING</div><div class="ceremony-stage ceremony-finished"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">CEREMONY COMPLETED</span><h2>'+kind+' Awards</h2><p>All '+awards.length+' award categories have been presented.</p><button class="outline-button" id="restartAwardCeremony">RESTART CEREMONY</button></div></div>';
    document.getElementById('restartAwardCeremony').addEventListener('click',()=>{if(confirm('Restart the '+kind+' Awards Ceremony from the first award?')){window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false});renderAwardCeremony(kind);}});
    return;
  }
  const current=awards[state.index],recipientList=current.recipients;
  const progress=Math.round((state.index/awards.length)*100);
  host.innerHTML='<div class="award-ceremony"><div class="eyebrow">SEASON '+getActiveSeason()+' • '+kind.toUpperCase()+' AWARDS</div><div class="ceremony-progress"><span>AWARD '+(state.index+1)+' OF '+awards.length+'</span><span>'+progress+'% COMPLETE</span></div><div class="ceremony-progress-track"><span style="width:'+progress+'%"></span></div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE AWARD GOES TO</span><h2>'+escapeHTML(current.title)+'</h2><div class="ceremony-title-rule"></div>'+(state.revealed?'<div class="ceremony-recipients">'+recipientList.map(person=>'<article class="ceremony-recipient"><div class="ceremony-portrait" data-ceremony-person="'+escapeHTML(person.id)+'"></div><div class="ceremony-recipient-name">'+escapeHTML(person.name)+'</div><div class="ceremony-recipient-country">'+escapeHTML((person.country||'').toUpperCase())+'</div></article>').join('')+'</div>':'<p class="ceremony-prompt">And the recipient is…</p>')+'<div class="ceremony-controls">'+(state.revealed?'<button class="gold-button" id="nextCeremonyAward">'+(state.index===awards.length-1?'FINISH CEREMONY':'NEXT AWARD')+'</button>':'<button class="gold-button" id="revealCeremonyAwardee">REVEAL AWARDEE</button>')+'</div></section><p class="ceremony-footnote">Original contestant registration portraits are used for this presentation.</p></div>';
  if(state.revealed){
    const people=await getContestants(),byId=new Map(people.map(person=>[person.id,person]));
    for(const person of recipientList){const full=byId.get(person.id)||person,node=host.querySelector('[data-ceremony-person="'+CSS.escape(person.id)+'"]');if(node&&full.photo){const img=document.createElement('img');img.alt=full.name;img.src=photoURL(full.photo);node.appendChild(img);}}
    document.getElementById('nextCeremonyAward').addEventListener('click',()=>{const next=state.index+1;window.UMOWSeasonStore.set(stateKey,next>=awards.length?{...state,index:next,complete:true}:{...state,index:next,revealed:false});renderAwardCeremony(kind);});
  }else{
    document.getElementById('revealCeremonyAwardee').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{...state,revealed:true});renderAwardCeremony(kind);});
  }
}
function bindAwardTabs(){
  document.querySelectorAll('[data-award-tab]').forEach(button=>button.addEventListener('click',()=>renderAwardsGallery(button.dataset.awardTab)));
}
async function renderPublicVoting() {
  const host=document.querySelector('.workspace-panel'),runs=getPreliminaryRuns();
  panelTitle.textContent='PUBLIC VOTING';
  if(!Object.keys(runs).length){host.innerHTML='<div class="reveal-gate"><h2>Public Voting Simulation</h2><p>Votes are added automatically each time a preliminary challenge is run.</p><button class="gold-button" id="goToChallenges">OPEN PRELIMINARY CHALLENGES</button></div>';document.getElementById('goToChallenges').addEventListener('click',()=>showPage('Preliminary Challenges'));return;}
  if(!window.UMOWSeasonStore.get('public_voting_revealed',false)){host.innerHTML='<div class="reveal-gate"><span class="eyebrow">SEASON '+getActiveSeason()+' • VOTING RESULTS LOCKED</span><h2>Public Voting</h2><p>'+Object.keys(runs).length+' voting rounds completed. Vote totals are hidden until you choose to reveal them.</p><button class="gold-button" id="revealPublicVotes">REVEAL VOTING TOTALS</button></div>';document.getElementById('revealPublicVotes').addEventListener('click',()=>{window.UMOWSeasonStore.set('public_voting_revealed',true);renderPublicVoting();});return;}
  const people=await getContestants(),votes=getPublicVotes(),rows=people.map(person=>({person,votes:votes[person.id]||0})).sort((a,b)=>b.votes-a.votes);
  host.innerHTML='<div class="challenge-scoreboard"><div class="eyebrow">SEASON '+getActiveSeason()+' • '+Object.keys(runs).length+' VOTING ROUNDS</div><h2>Public Voting Results</h2><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>COUNTRY</th><th>TOTAL VOTES</th></tr></thead><tbody>'+rows.map((row,i)=>'<tr><td>'+(i+1)+'</td><td>'+escapeHTML(row.person.name)+'</td><td>'+escapeHTML((row.person.country||'').toUpperCase())+'</td><td>'+row.votes.toLocaleString()+'</td></tr>').join('')+'</tbody></table></div></div>';
}
function swimwearDBRequest(mode,operation){
  return openContestantDB().then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction('swimwearPhotos',mode),store=tx.objectStore('swimwearPhotos');
    let request, queued = null;
    try {
      request = operation(store);
      if (mode === 'readwrite' && request) request.onsuccess = () => {
        if (request.result !== undefined && request.result !== null) {
          const readBack = store.get(request.result);
          readBack.onsuccess = () => { queued = readBack.result || null; };
        }
      };
    } catch(error){db.close();reject(error);return;}
    tx.oncomplete=()=>{
      db.close();
      if (queued && Number.isInteger(Number(queued.season))) {
        window.UMOWCloudSync?.queueRecord(queued.season, 'indexeddb_swimwearPhotos', queued.id, queued).catch(err=>console.warn('UMW sync queue:',err));
      }
      resolve(request?.result);
    };
    tx.onerror=()=>{db.close();reject(tx.error);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  }));
}
function swimwearPhotoId(personId){return getActiveSeason()+'|'+personId;}
async function getSwimwearPhoto(personId){return swimwearDBRequest('readonly',store=>store.get(swimwearPhotoId(personId)));}
async function saveSwimwearPhoto(personId,dataUrl){
  return swimwearDBRequest('readwrite',store=>store.put({id:swimwearPhotoId(personId),season:getActiveSeason(),contestantId:personId,dataUrl,updatedAt:Date.now()}));
}
async function getSwimwearFinalists(){
  const people=await getContestants(),scores=getPreliminaryScores(),votes=getPublicVotes();
  const ranked=people.map(person=>{
    const averages=Array.from({length:15},(_,i)=>averageScores(scores[i]?.[person.id]||[]));
    return {person,average:averages.every(value=>value!==null)?averages.reduce((a,b)=>a+b,0)/15:null,votes:Number(votes[person.id]||0)};
  }).filter(row=>row.average!==null).sort((a,b)=>b.average-a.average||a.person.name.localeCompare(b.person.name));
  const top35=ranked.slice(0,35),topIds=new Set(top35.map(row=>row.person.id));
  const choice=[...ranked].sort((a,b)=>b.votes-a.votes||b.average-a.average||a.person.name.localeCompare(b.person.name))[0]||null;
  const wildcard=choice&&!topIds.has(choice.person.id)?choice:null;
  return [...top35,...(wildcard?[wildcard]:[])].map(row=>row.person);
}
function getSwimwearState(){return window.UMOWSeasonStore.get('swimwear_competition_state',{index:0,completed:false});}
function setSwimwearState(state){window.UMOWSeasonStore.set('swimwear_competition_state',state);}
function swimwearJudgeScore(personId,judgeIndex){return scoreFor(getActiveSeason(),personId,20,judgeIndex);}
async function renderSwimwearStudio(){
  const host=document.querySelector('.workspace-panel');panelTitle.textContent='SWIMWEAR COMPETITION STUDIO';
  if(!allPreliminaryComplete()){
    host.innerHTML='<div class="reveal-gate"><h2>Swimwear Competition</h2><p>Complete the preliminary stage and Top 35 / wildcard qualification before starting Swimwear.</p><button class="gold-button" id="swimwearPrerequisite">OPEN TOP 35 ANNOUNCEMENT</button></div>';
    document.getElementById('swimwearPrerequisite').addEventListener('click',()=>showPage('Top 35 / 36 Announcement'));return;
  }
  const finalists=await getSwimwearFinalists(),state=getSwimwearState(),saved=window.UMOWSeasonStore.get('swimwear_final_scores',{});
  window.UMOWSeasonStore.set('swimwear_finalist_ids',finalists.map(person=>person.id));
  if(!finalists.length){host.innerHTML='<div class="reveal-gate"><h2>No qualified contestants</h2><p>There are no eligible Top 35 contestants yet.</p></div>';return;}
  if(state.index>=finalists.length&&!state.completed){setSwimwearState({...state,index:finalists.length,completed:true});return renderSwimwearStudio();}
  const gallery=await Promise.all(finalists.map(async person=>({person,photo:await getSwimwearPhoto(person.id),score:saved[person.id]||null})));
  const current=state.completed?null:finalists[state.index];
  const currentPhoto=current?await getSwimwearPhoto(current.id):null;
  const completedCount=finalists.filter(person=>!!saved[person.id]).length;
  host.innerHTML='<div class="swimwear-studio"><div class="eyebrow">SEASON '+getActiveSeason()+' • '+finalists.length+' QUALIFIED CONTESTANTS • 16-JUDGE PANEL</div><div class="swimwear-studio-heading"><div><h2>SWIMWEAR COMPETITION</h2><p>Director, upload the contestant photo and enter your score. The other 15 judges are simulated when you advance.</p></div><div class="swimwear-progress-count">'+completedCount+' / '+finalists.length+' SCORED</div></div>'+(state.completed?'<section class="swimwear-complete"><span class="ceremony-crown">♛</span><h2>SWIMWEAR COMPETITION COMPLETED</h2><p>All '+finalists.length+' contestants have a saved photo and 16-judge score.</p><button class="outline-button" id="revisitSwimwearPhotos">REVISIT CONTESTANTS / REPLACE PHOTOS</button><button class="outline-button" id="openSwimwearScoreboard">VIEW SWIMWEAR SCOREBOARD</button></section>':'<section class="swimwear-center-stage"><div class="swimwear-current-meta"><span>CONTESTANT '+(state.index+1)+' OF '+finalists.length+'</span><span>'+escapeHTML((current.country||'').toUpperCase())+'</span></div><h2>'+escapeHTML(current.name)+'</h2><div class="swimwear-main-frame" id="swimwearMainFrame">'+(currentPhoto?'<img src="'+currentPhoto.dataUrl+'" alt="'+escapeHTML(current.name)+' swimwear photo">':'<div class="swimwear-photo-placeholder"><span>♛</span><strong>CONTESTANT PHOTO</strong><small>Upload the official swimwear competition photo</small></div>')+'</div><div class="swimwear-upload-row"><label class="outline-button swimwear-upload-label" for="swimwearPhotoInput">'+(currentPhoto?'REPLACE SWIMWEAR PHOTO':'UPLOAD SWIMWEAR PHOTO')+'<input id="swimwearPhotoInput" type="file" accept="image/*"></label></div><div class="swimwear-director-score"><label for="swimwearDirectorScore">DIRECTOR\'S SCORE — JUDGE 16</label><input id="swimwearDirectorScore" type="number" min="0" max="100" step="0.01" placeholder="Enter score (0–100)" value="'+(saved[current.id]?.directorScore??'')+'"><small>Your score is equally weighted with the other 15 judges.</small></div><button class="outline-button" id="previousSwimwearContestant" '+(state.index===0?'disabled':'')+'>PREVIOUS CONTESTANT</button><button class="gold-button swimwear-next" id="nextSwimwearContestant">'+(state.index===finalists.length-1?'SAVE & FINISH COMPETITION':'SAVE SCORE & NEXT CONTESTANT')+'</button><p class="swimwear-feedback" id="swimwearFeedback" role="status"></p></section>')+'<section class="swimwear-gallery-section"><div class="swimwear-gallery-heading"><div><span class="eyebrow">OFFICIAL SWIMWEAR PHOTOS</span><h2>CONTESTANT GALLERY</h2></div><strong>'+finalists.length+' CONTESTANTS</strong></div><div class="swimwear-gallery-grid count-'+finalists.length+'">'+gallery.map((item,index)=>'<article class="swimwear-gallery-card '+(item.score?'is-scored':'')+'">'+(item.photo?'<button type="button" class="swimwear-gallery-photo swimwear-photo-view" data-swimwear-view="'+escapeHTML(item.person.id)+'" aria-label="View '+escapeHTML(item.person.name)+' swimwear photo"><img src="'+item.photo.dataUrl+'" alt="'+escapeHTML(item.person.name)+' swimwear photo"></button>':'<div class="swimwear-gallery-photo"><span>PHOTO PENDING</span></div>')+'<b>'+(index+1)+'. '+escapeHTML(item.person.name)+'</b><small>'+escapeHTML((item.person.country||'').toUpperCase())+'</small></article>').join('')+'</div></section><div class="swimwear-photo-lightbox" id="swimwearPhotoLightbox" hidden><button type="button" id="closeSwimwearPhoto">CLOSE ✕</button><img id="swimwearPhotoLarge" alt="Enlarged swimwear contestant photo"><p id="swimwearPhotoCaption"></p></div></div>';
  const photoLightbox=document.getElementById('swimwearPhotoLightbox');
  const closePhoto=()=>{photoLightbox.hidden=true;document.getElementById('swimwearPhotoLarge').src='';};
  document.getElementById('closeSwimwearPhoto').addEventListener('click',closePhoto);
  photoLightbox.addEventListener('click',event=>{if(event.target===photoLightbox)closePhoto();});
  host.querySelectorAll('[data-swimwear-view]').forEach(button=>button.addEventListener('click',()=>{
    const item=gallery.find(entry=>entry.person.id===button.dataset.swimwearView);
    if(!item?.photo)return;
    document.getElementById('swimwearPhotoLarge').src=item.photo.dataUrl;
    document.getElementById('swimwearPhotoCaption').textContent=item.person.name+' • '+(item.person.country||'').toUpperCase();
    photoLightbox.hidden=false;
  }));
  if(state.completed){document.getElementById('openSwimwearScoreboard').addEventListener('click',()=>showPage('Swimwear Scoreboard'));document.getElementById('revisitSwimwearPhotos').addEventListener('click',()=>{setSwimwearState({...state,index:finalists.length-1,completed:false});renderSwimwearStudio();});return;}
  document.getElementById('previousSwimwearContestant').addEventListener('click',()=>{if(state.index>0){setSwimwearState({...state,index:state.index-1,completed:false});renderSwimwearStudio();}});
  document.getElementById('swimwearPhotoInput').addEventListener('change',async event=>{
    const file=event.target.files?.[0];if(!file)return;
    if(!file.type.startsWith('image/')){alert('Please choose an image file.');return;}
    const reader=new FileReader();reader.onload=async()=>{await saveSwimwearPhoto(current.id,String(reader.result));renderSwimwearStudio();};reader.readAsDataURL(file);
  });
  document.getElementById('nextSwimwearContestant').addEventListener('click',async()=>{
    const feedback=document.getElementById('swimwearFeedback'),scoreInput=document.getElementById('swimwearDirectorScore'),director=Number(scoreInput.value),photo=await getSwimwearPhoto(current.id);
    if(!photo){feedback.textContent='Please upload this contestant’s swimwear photo first.';return;}
    if(!scoreInput.value.trim()||!Number.isFinite(director)||director<0||director>100){feedback.textContent='Enter a valid Director score from 0 to 100.';return;}
    if(saved[current.id]){const next=state.index+1;setSwimwearState(next>=finalists.length?{...state,index:next,completed:true}:{...state,index:next,completed:false});renderSwimwearStudio();return;}
    const judges=Array.from({length:15},(_,i)=>swimwearJudgeScore(current.id,i));
    const allScores=[...judges,director],average=allScores.reduce((sum,value)=>sum+value,0)/16;
    saved[current.id]={contestantId:current.id,name:current.name,country:current.country,judgeScores:judges,directorScore:director,allScores,average,photoId:swimwearPhotoId(current.id),savedAt:Date.now()};
    window.UMOWSeasonStore.set('swimwear_final_scores',saved);
    const next=state.index+1;setSwimwearState(next>=finalists.length?{...state,index:next,completed:true}:{...state,index:next,completed:false});
    renderSwimwearStudio();
  });
}
function renderSwimwearScoreboard(){
  const host=document.querySelector('.workspace-panel');panelTitle.textContent='SWIMWEAR SCOREBOARD';
  const results=window.UMOWSeasonStore.get('swimwear_final_scores',{});
  const people=window.UMOWSeasonStore.get('swimwear_finalist_ids',[]);
  const rows=people.map(id=>results[id]).filter(Boolean).sort((a,b)=>b.average-a.average);
  host.innerHTML='<div class="challenge-scoreboard"><div class="eyebrow">SEASON '+getActiveSeason()+' • 16 JUDGES • DIRECTOR IS JUDGE 16</div><h2>Swimwear Scoreboard</h2><p class="score-instructions">Each average is the equally weighted total of 15 simulated judges and the Director’s manual score, divided by 16.</p><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>COUNTRY</th><th>15 JUDGES</th><th>DIRECTOR (16)</th><th>FINAL AVERAGE</th></tr></thead><tbody>'+rows.map((row,index)=>'<tr><td>'+(index+1)+'</td><td>'+escapeHTML(row.name)+'</td><td>'+escapeHTML((row.country||'').toUpperCase())+'</td><td>'+row.judgeScores.reduce((sum,value)=>sum+value,0).toFixed(2)+'</td><td>'+Number(row.directorScore).toFixed(2)+'</td><td>'+Number(row.average).toFixed(2)+'</td></tr>').join('')+'</tbody></table></div></div>';
}
function formalPhotoId(id){return getActiveSeason()+'|formal|'+id;}
async function getFormalPhoto(id){return swimwearDBRequest('readonly',store=>store.get(formalPhotoId(id)));}
async function saveFormalPhoto(id,dataUrl){return swimwearDBRequest('readwrite',store=>store.put({id:formalPhotoId(id),season:getActiveSeason(),contestantId:id,dataUrl,updatedAt:Date.now(),competition:'formal'}));}
function getFormalState(){return window.UMOWSeasonStore.get('formal_competition_state',{index:0,completed:false});}
function setFormalState(state){window.UMOWSeasonStore.set('formal_competition_state',state);}
function formalJudgeScore(id,index){return scoreFor(getActiveSeason(),id,21,index);}
async function getFormalFinalists(){
 const scores=window.UMOWSeasonStore.get('swimwear_final_scores',{});
 const values=row=>Array.isArray(row?.allScores)&&row.allScores.length===16?row.allScores:
  (Array.isArray(row?.judgeScores)&&row.judgeScores.length===15&&Number.isFinite(Number(row?.directorScore))?[...row.judgeScores,Number(row.directorScore)]:[]);
 const scored=Object.values(scores).filter(row=>row&&row.contestantId&&values(row).length===16&&values(row).every(v=>Number.isFinite(Number(v))))
  .sort((a,b)=>Number(b.average||values(b).reduce((s,v)=>s+Number(v),0)/16)-Number(a.average||values(a).reduce((s,v)=>s+Number(v),0)/16)||String(a.name||'').localeCompare(String(b.name||'')))
  .slice(0,15).map(row=>({id:row.contestantId,name:row.name,country:row.country}));
 if(scored.length===15)return scored;
 // Season 2 already has a saved official Top 15 list and 15 formal score records.
 // Use that archived list instead of blocking the studio because its older Swimwear
 // score snapshot is incomplete in cloud storage.
 const archivedIds=window.UMOWSeasonStore.get('formal_finalist_ids',[]);
 if(Number(getActiveSeason())===2&&Array.isArray(archivedIds)&&archivedIds.length===15){
  const people=await getContestants(),byId=new Map(people.map(person=>[person.id,person]));
  const archived=archivedIds.map(id=>byId.get(id)).filter(Boolean).map(person=>({id:person.id,name:person.name,country:person.country}));
  if(archived.length===15)return archived;
 }
 return scored;
}
async function renderFormalWearStudio(){
 const host=document.querySelector('.workspace-panel');panelTitle.textContent='FORMAL WEAR COMPETITION STUDIO';
 const announcement=window.UMOWSeasonStore.get('top15_announcement_progress',{});
 if(!announcement.complete){host.innerHTML='<div class="reveal-gate"><h2>Formal Wear Competition</h2><p>Complete the Top 15 announcement before starting Formal Wear.</p><button class="gold-button" id="formalPrerequisite">OPEN TOP 15 ANNOUNCEMENT</button></div>';document.getElementById('formalPrerequisite').addEventListener('click',()=>showPage('Top 15 Announcement'));return;}
 const finalists=await getFormalFinalists(),state=getFormalState(),saved=window.UMOWSeasonStore.get('formal_final_scores',{});
 if(finalists.length!==15){host.innerHTML='<div class="reveal-gate"><h2>Top 15 results unavailable</h2><p>All fifteen saved Swimwear finalists are required. Existing results remain unchanged.</p></div>';return;}
 window.UMOWSeasonStore.set('formal_finalist_ids',finalists.map(p=>p.id));
 if(state.index>=15&&!state.completed){setFormalState({...state,index:15,completed:true});return renderFormalWearStudio();}
 const gallery=await Promise.all(finalists.map(async person=>({person,photo:await getFormalPhoto(person.id),score:saved[person.id]||null})));
 const current=state.completed?null:finalists[state.index],photo=current?await getFormalPhoto(current.id):null,done=finalists.filter(p=>saved[p.id]).length;
 host.innerHTML='<div class="swimwear-studio formalwear-studio"><div class="eyebrow">FORMAL WEAR COMPETITION • 15 FINALISTS • 16-JUDGE PANEL</div><div class="swimwear-studio-heading"><div><h2>FORMAL WEAR COMPETITION</h2><p>Upload the official formal wear photo and enter your Director score. The other 15 judges are simulated when you advance.</p></div><div class="swimwear-progress-count">'+done+' / 15 SCORED</div></div>'+(state.completed?'<section class="swimwear-complete"><span class="ceremony-crown">♛</span><h2>FORMAL WEAR COMPETITION COMPLETED</h2><p>All 15 finalists have saved photos and 16-judge scores.</p><button class="outline-button" id="revisitFormalPhotos">REVISIT FINALISTS / REPLACE PHOTOS</button><button class="outline-button" id="openFormalScoreboard">VIEW FORMAL WEAR SCOREBOARD</button></section>':'<section class="swimwear-center-stage"><div class="swimwear-current-meta"><span>FINALIST '+(state.index+1)+' OF 15</span><span>'+escapeHTML((current.country||'').toUpperCase())+'</span></div><h2>'+escapeHTML(current.name)+'</h2><div class="swimwear-main-frame">'+(photo?'<img src="'+photo.dataUrl+'" alt="'+escapeHTML(current.name)+' formal wear photo">':'<div class="swimwear-photo-placeholder"><span>♛</span><strong>FORMAL WEAR PHOTO</strong><small>Upload the official competition photo</small></div>')+'</div><div class="swimwear-upload-row"><label class="outline-button swimwear-upload-label" for="formalPhotoInput">UPLOAD / REPLACE FORMAL WEAR PHOTO<input id="formalPhotoInput" type="file" accept="image/*"></label></div><div class="swimwear-director-score"><label for="formalDirectorScore">DIRECTOR SCORE — JUDGE 16</label><input id="formalDirectorScore" type="number" min="0" max="100" step="0.01" placeholder="Enter score (0–100)" value="'+(saved[current.id]?.directorScore??'')+'"><small>Your score is equally weighted with the other 15 judges.</small></div><button class="outline-button" id="previousFormalContestant" '+(state.index===0?'disabled':'')+'>PREVIOUS CONTESTANT</button><button class="gold-button swimwear-next" id="nextFormalContestant">SAVE SCORE & NEXT FINALIST</button><p class="swimwear-feedback" id="formalFeedback" role="status"></p></section>')+'<section class="swimwear-gallery-section"><div class="swimwear-gallery-heading"><div><span class="eyebrow">OFFICIAL FORMAL WEAR PHOTOS</span><h2>TOP 15 FINALIST GALLERY</h2></div><strong>15 FINALISTS</strong></div><div class="swimwear-gallery-grid count-15">'+gallery.map((item,index)=>'<article class="swimwear-gallery-card '+(item.score?'is-scored':'')+'">'+(item.photo?'<button type="button" class="swimwear-gallery-photo" data-formal-view="'+escapeHTML(item.person.id)+'"><img src="'+item.photo.dataUrl+'" alt="'+escapeHTML(item.person.name)+' formal wear photo"></button>':'<div class="swimwear-gallery-photo"><span>PHOTO PENDING</span></div>')+'<b>'+(index+1)+'. '+escapeHTML(item.person.name)+'</b><small>'+escapeHTML((item.person.country||'').toUpperCase())+'</small></article>').join('')+'</div></section><div class="swimwear-photo-lightbox" id="formalPhotoLightbox" hidden><button type="button" id="closeFormalPhoto">CLOSE ✕</button><img id="formalPhotoLarge" alt=""><p id="formalPhotoCaption"></p></div></div>';
 const lightbox=document.getElementById('formalPhotoLightbox'),close=()=>{lightbox.hidden=true;document.getElementById('formalPhotoLarge').src='';};
 document.getElementById('closeFormalPhoto').addEventListener('click',close);lightbox.addEventListener('click',e=>{if(e.target===lightbox)close();});
 host.querySelectorAll('[data-formal-view]').forEach(button=>button.addEventListener('click',()=>{const item=gallery.find(x=>x.person.id===button.dataset.formalView);if(!item?.photo)return;document.getElementById('formalPhotoLarge').src=item.photo.dataUrl;document.getElementById('formalPhotoCaption').textContent=item.person.name+' • '+(item.person.country||'').toUpperCase();lightbox.hidden=false;}));
 if(state.completed){document.getElementById('openFormalScoreboard').addEventListener('click',()=>showPage('Formal Wear Scoreboard'));document.getElementById('revisitFormalPhotos').addEventListener('click',()=>{setFormalState({...state,index:finalists.length-1,completed:false});renderFormalWearStudio();});return;}
  document.getElementById('previousFormalContestant').addEventListener('click',()=>{if(state.index>0){setFormalState({...state,index:state.index-1,completed:false});renderFormalWearStudio();}});
 document.getElementById('formalPhotoInput').addEventListener('change',e=>{const file=e.target.files?.[0];if(!file)return;if(!file.type.startsWith('image/')){alert('Please choose an image file.');return;}const reader=new FileReader();reader.onload=async()=>{await saveFormalPhoto(current.id,String(reader.result));renderFormalWearStudio();};reader.readAsDataURL(file);});
 document.getElementById('nextFormalContestant').addEventListener('click',async()=>{
  const feedback=document.getElementById('formalFeedback'),input=document.getElementById('formalDirectorScore'),director=Number(input.value),savedPhoto=await getFormalPhoto(current.id);
  if(!savedPhoto){feedback.textContent='Please upload this finalist photo first.';return;}
  if(!input.value.trim()||!Number.isFinite(director)||director<0||director>100){feedback.textContent='Enter a valid score from 0 to 100.';return;}
  if(saved[current.id]){const next=state.index+1;setFormalState(next>=finalists.length?{...state,index:next,completed:true}:{...state,index:next,completed:false});renderFormalWearStudio();return;}
  const judges=Array.from({length:15},(_,i)=>formalJudgeScore(current.id,i)),allScores=[...judges,director],average=allScores.reduce((sum,v)=>sum+v,0)/16;
  saved[current.id]={contestantId:current.id,name:current.name,country:current.country,judgeScores:judges,directorScore:director,allScores,average,photoId:formalPhotoId(current.id),savedAt:Date.now()};
  window.UMOWSeasonStore.set('formal_final_scores',saved);const next=state.index+1;setFormalState(next>=15?{...state,index:15,completed:true}:{...state,index:next,completed:false});renderFormalWearStudio();
 });
}
const qnaQuestionBank = [
 {topic:"POLITICS & GOVERNANCE",questions:["What quality should every world leader possess, and why?","How can young people help strengthen democracy in their communities?","What is one practical way governments can rebuild public trust?","How should leaders balance national security with individual freedom?","What does responsible leadership look like during a national crisis?"]},
 {topic:"SOCIAL ISSUES",questions:["What social issue deserves more attention from the world today?","How can communities reduce discrimination and promote inclusion?","What responsibility do public figures have in addressing social problems?","How can we bridge the gap between generations?","What is one meaningful action that can help reduce poverty?"]},
 {topic:"PERSONAL VALUES",questions:["What personal experience has most shaped your values?","What does success mean to you beyond titles and recognition?","What is one weakness you have worked hard to overcome?","When have you had to choose between what is easy and what is right?","What principle would you never compromise, even under pressure?"]},
 {topic:"GLOBAL ISSUES",questions:["What should be the world's highest priority in addressing climate change?","How can countries cooperate more effectively despite cultural differences?","What is the greatest opportunity and risk presented by artificial intelligence?","How can international pageants encourage meaningful global citizenship?","What does global solidarity mean in a divided world?"]},
 {topic:"PERSONALITY & CHARACTER",questions:["How do you respond when someone strongly disagrees with your beliefs?","What does empathy look like in everyday actions?","Who has influenced the way you see the world, and how?","How do you remain authentic while representing a global organization?","What is the most important lesson failure has taught you?"]},
 {topic:"MEDIA & TECHNOLOGY",questions:["How should society respond to misinformation on social media?","Do you believe technology brings people closer together or pushes them apart? Explain.","What responsibility do influencers have toward younger audiences?","How can people protect meaningful human connection in a digital world?","Should digital platforms be more accountable for harmful content?"]},
 {topic:"CULTURE & IDENTITY",questions:["How can we preserve cultural identity while embracing globalization?","What can people learn from cultures different from their own?","How would you use your platform to promote respect for cultural diversity?","What does being a global citizen mean to you?","How can traditions evolve without losing their meaning?"]},
 {topic:"PAGEANTRY & ADVOCACY",questions:["What makes a titleholder impactful long after the crown is removed?","How would you turn your advocacy into measurable action?","Why should the world listen to the voice of the modern man?","How would you use the Ultimate Man of the World platform to inspire others?","What is more important for a titleholder: influence or integrity?"]}
];
const qnaAnswerBank = {
 "POLITICS & GOVERNANCE":[
 "Leadership begins with integrity. A leader must be honest, accountable, and willing to listen, especially to people whose voices are often ignored. Policies matter, but trust is what allows a nation to move forward together.",
 "Young people strengthen democracy when they stay informed, participate peacefully, and hold leaders accountable. Our generation should not wait for permission to contribute; we can volunteer, vote when eligible, and bring thoughtful solutions to our communities.",
 "Public trust is rebuilt through transparency and consistent action. Governments should explain decisions clearly, use public resources responsibly, and welcome independent scrutiny. People need to see that promises become measurable results."
 ],
 "SOCIAL ISSUES":[
 "The issue I would highlight is unequal access to opportunity. Talent exists everywhere, but access to education, healthcare, and safe communities does not. Progress means removing those barriers so every person has a fair chance to succeed.",
 "Inclusion is not simply inviting people into a room; it is making sure they are respected and heard once they arrive. We can begin by challenging stereotypes, listening without prejudice, and creating spaces where differences are treated as strengths.",
 "Public figures should use their visibility responsibly. We should listen to affected communities, share credible information, support practical solutions, and remain involved after the headlines fade. Awareness is important, but sustained action is what creates change."
 ],
 "PERSONAL VALUES":[
 "The experiences that shape us most are often the moments that challenge our comfort. They teach us humility, patience, and gratitude. I have learned that character is not defined by what we achieve, but by how we treat people along the way.",
 "Success is meaningful when it creates value beyond ourselves. Titles and recognition may open doors, but purpose is what gives those opportunities direction. I measure success by the lives I can positively influence and the person I continue becoming.",
 "I believe integrity is a principle I should never compromise. There will always be pressure to choose the easier path, but trust takes years to build and only moments to lose. Doing what is right matters even when nobody is watching."
 ],
 "GLOBAL ISSUES":[
 "Climate change requires both global cooperation and local responsibility. Governments must invest in cleaner systems, businesses must innovate responsibly, and individuals can support sustainable choices. No single country can solve this alone, because the consequences cross every border.",
 "Countries cooperate best when they recognize that differences do not prevent shared goals. Respectful dialogue, fair partnerships, education, and cultural exchange help us find common ground while protecting each nation's dignity.",
 "Artificial intelligence offers opportunities in education, healthcare, and productivity, but it also raises concerns about privacy, bias, and misinformation. Innovation must be guided by human rights, transparency, and accountability so technology serves people."
 ],
 "PERSONALITY & CHARACTER":[
 "When someone disagrees with me, I first try to understand the reason behind their perspective. Listening does not mean I must abandon my beliefs; it means I respect the person enough to have a thoughtful conversation and learn where I can.",
 "Empathy becomes real through action: listening without judgment, offering help without expecting recognition, and considering how our decisions affect others. Small acts of respect can make people feel seen and valued.",
 "Failure has taught me that setbacks are not the opposite of progress; they are part of it. What matters is having the courage to reflect, take responsibility, and return with a better understanding of what needs to change."
 ],
 "MEDIA & TECHNOLOGY":[
 "We should respond to misinformation by checking sources before sharing, supporting media literacy, and correcting false claims respectfully. Platforms also have a responsibility to make reliable information easier to find and harmful manipulation harder to spread.",
 "Technology can bring people closer when it helps us communicate across distance, but it can also distract us from the people beside us. The difference depends on how intentionally we use it. Digital connection should strengthen, not replace, human connection.",
 "Influencers should remember that visibility carries responsibility. Especially when speaking to young audiences, they should be honest about facts, disclose commercial interests, and promote messages that encourage confidence, respect, and critical thinking."
 ],
 "CULTURE & IDENTITY":[
 "We preserve culture by practicing our traditions, teaching our languages, and sharing our stories with younger generations. Globalization does not have to erase identity; it can give us more opportunities to introduce our heritage to the world.",
 "Other cultures teach us that there are many meaningful ways to live, communicate, and understand community. Approaching those differences with curiosity instead of judgment helps build respect and reminds us that our shared humanity is greater than our borders.",
 "Being a global citizen means understanding that our choices affect people beyond our immediate community. It means respecting cultural differences, caring about shared challenges, and contributing to a world where everyone has the chance to live with dignity."
 ],
 "PAGEANTRY & ADVOCACY":[
 "A titleholder's impact should be measured by what continues after the applause. A crown gives visibility, but service gives it meaning. The most memorable titleholder is someone who turns attention into opportunities and inspiration into lasting action.",
 "I would begin by listening to the people most affected by my advocacy, then set clear goals with trusted community partners. I would measure progress through real outcomes, report honestly, and keep working even when the cameras are gone.",
 "Integrity is the foundation of influence. Influence can attract attention, but integrity determines whether that attention deserves trust. A titleholder should lead by example, remain accountable, and make sure every public promise is supported by action."
 ]
};
function qnaAnswerFor(topic){const choices=qnaAnswerBank[topic]||qnaAnswerBank["PAGEANTRY & ADVOCACY"];return choices[Math.floor(Math.random()*choices.length)];}
function shuffleQna(items){const a=items.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
async function renderQnaStudio(){
 const host=document.querySelector('.workspace-panel'),finalistCount=grandFinalistCount();panelTitle.textContent='QUESTION & ANSWER COMPETITION';
 const top7State=window.UMOWSeasonStore.get('top7_announcement_progress',{});
 if(!top7State.complete){host.innerHTML='<div class="reveal-gate"><h2>Question & Answer Competition</h2><p>Complete the Top '+finalistCount+' announcement before starting the Q&A round.</p><button class="gold-button" id="qnaTop7Gate">OPEN TOP '+finalistCount+' ANNOUNCEMENT</button></div>';document.getElementById('qnaTop7Gate').addEventListener('click',()=>showPage('Top 7 Announcement'));return;}
 const formalIds=window.UMOWSeasonStore.get('formal_finalist_ids',[]),formalScores=window.UMOWSeasonStore.get('formal_final_scores',{}),ranked=formalIds.map(id=>formalScores[id]).filter(Boolean).sort((a,b)=>b.average-a.average),top7=ranked.slice(0,finalistCount).map(x=>x.contestantId);
 if(top7.length!==finalistCount){host.innerHTML='<div class="reveal-gate"><h2>Top '+finalistCount+' data unavailable</h2><p>'+finalistCount+' completed Formal Wear results are required.</p></div>';return;}
 const people=await getContestants(),byId=new Map(people.map(p=>[p.id,p])),finalists=top7.map(id=>byId.get(id)).filter(Boolean);
 if(finalists.length!==finalistCount){host.innerHTML='<div class="reveal-gate"><h2>Finalist profiles unavailable</h2><p>Please check the saved Top '+finalistCount+' contestant records.</p></div>';return;}
 const stateKey='qna_competition_state',scoreKey='qna_final_scores';let state=window.UMOWSeasonStore.get(stateKey,null),saved=window.UMOWSeasonStore.get(scoreKey,{});
 const getPhoto=async id=>{const row=await getFormalPhoto(id);return row?.dataUrl||'';};
 if(!state?.started){
  host.innerHTML='<div class="swimwear-studio formalwear-studio"><div class="eyebrow">GRAND FINALS • TOP '+finalistCount+' • 16-JUDGE PANEL</div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><h2>THE QUESTION & ANSWER COMPETITION</h2><p>'+finalistCount+' finalists will compete in a randomized order. Each contestant draws one judge from the official 15-judge panel, receives a question, and waits for the Director score before the 15 simulated judge scores are generated.</p><div class="ceremony-count">POLITICS • SOCIAL ISSUES • PERSONAL VALUES • GLOBAL TOPICS</div><button class="gold-button" id="beginQna">BEGIN Q&A COMPETITION</button></section></div>';
  document.getElementById('beginQna').addEventListener('click',()=>{const order=shuffleQna(finalists.map(p=>p.id)),draws=shuffleQna(preliminaryJudges).slice(0,finalistCount),rounds={};order.forEach((id,i)=>{const category=qnaQuestionBank[Math.floor(Math.random()*qnaQuestionBank.length)],question=category.questions[Math.floor(Math.random()*category.questions.length)];rounds[id]={judge:draws[i],topic:category.topic,question,answer:qnaAnswerFor(category.topic)};});window.UMOWSeasonStore.set(stateKey,{started:true,index:0,orderIds:order,rounds,completed:false});renderQnaStudio();});return;
 }
 const order=state.orderIds||[],done=order.filter(id=>!!saved[id]).length;
 if(state.completed||done===finalistCount){window.UMOWSeasonStore.set(stateKey,{...state,completed:true,index:finalistCount});host.innerHTML='<div class="swimwear-studio formalwear-studio"><section class="swimwear-complete"><span class="ceremony-crown">♛</span><h2>Q&A COMPETITION COMPLETED</h2><p>All '+finalistCount+' finalists have completed their question and received 16-judge scores.</p><button class="gold-button" id="qnaScoreboardButton">VIEW Q&A SCOREBOARD</button></section></div>';document.getElementById('qnaScoreboardButton').addEventListener('click',()=>showPage('Q and A Scoreboard'));return;}
 let index=Number(state.index||0);while(index<finalistCount&&saved[order[index]])index++;if(index>=finalistCount){window.UMOWSeasonStore.set(stateKey,{...state,index:finalistCount,completed:true});return renderQnaStudio();}
 const id=order[index],person=byId.get(id),round=state.rounds[id],photo=await getPhoto(id),prior=saved[id];
 host.innerHTML='<div class="swimwear-studio formalwear-studio qna-studio"><div class="eyebrow">GRAND FINALS • QUESTION & ANSWER • 16 JUDGES</div><div class="swimwear-studio-heading"><div><h2>THE QUESTION & ANSWER COMPETITION</h2><p>Contestant order is randomized. Each judge is drawn once from the official panel.</p></div><div class="swimwear-progress-count">'+done+' / '+finalistCount+' COMPLETED</div></div><section class="swimwear-center-stage"><div class="swimwear-current-meta"><span>CONTESTANT '+(index+1)+' OF '+finalistCount+'</span><span>'+escapeHTML((person.country||'').toUpperCase())+'</span></div><h2>'+escapeHTML(person.name)+'</h2><div class="swimwear-main-frame">'+(photo?'<img src="'+photo+'" alt="'+escapeHTML(person.name)+' formal wear portrait">':'<div class="swimwear-photo-placeholder"><strong>FORMAL WEAR PHOTO NOT FOUND</strong></div>')+'</div><div class="ceremony-count">JUDGE DRAWN: '+escapeHTML(round.judge)+'</div><div class="ceremony-kicker">'+escapeHTML(round.topic)+'</div><blockquote class="qna-question">'+escapeHTML(round.question)+'</blockquote><div class="qna-answer-entry"><label>CONTESTANT&#39;S ANSWER</label><p class="qna-generated-answer">'+escapeHTML(round.answer||qnaAnswerFor(round.topic))+'</p><small>Official simulated contestant response • automatically generated and saved.</small></div><div class="swimwear-director-score"><label for="qnaDirectorScore">DIRECTOR SCORE — JUDGE 16</label><input id="qnaDirectorScore" type="number" min="0" max="100" step="0.01" placeholder="Enter score (0–100)"><small>After saving your score, the 15 simulated judges will automatically score this answer.</small></div><button class="gold-button swimwear-next" id="saveQnaScore">'+(index===finalistCount-1?'SAVE SCORE & FINISH Q&A':'SAVE SCORE & NEXT CONTESTANT')+'</button><p class="swimwear-feedback" id="qnaFeedback" role="status"></p></section><div class="ceremony-count">15 OFFICIAL JUDGES • '+finalistCount+' RANDOM QUESTIONS • 16 SCORES PER CONTESTANT</div></div>';
 document.getElementById('saveQnaScore').addEventListener('click',()=>{const answer=round.answer||qnaAnswerFor(round.topic),input=document.getElementById('qnaDirectorScore'),director=Number(input.value),feedback=document.getElementById('qnaFeedback');if(!input.value.trim()||!Number.isFinite(director)||director<0||director>100){feedback.textContent='Enter a valid Director score from 0 to 100.';return;}if(saved[id]){feedback.textContent='This contestant already has a saved Q&A score.';return;}const judges=Array.from({length:15},(_,i)=>scoreFor(getActiveSeason(),id,22,i)),allScores=[...judges,director],average=allScores.reduce((sum,v)=>sum+v,0)/16;saved[id]={contestantId:id,name:person.name,country:person.country,judge:round.judge,topic:round.topic,question:round.question,answer,judgeScores:judges,directorScore:director,allScores,average,savedAt:Date.now()};window.UMOWSeasonStore.set(scoreKey,saved);const next=index+1;window.UMOWSeasonStore.set(stateKey,{...state,index:next,completed:next>=finalistCount});renderQnaStudio();});
}
function renderQnaScoreboard(){
 const host=document.querySelector('.workspace-panel'),finalistCount=grandFinalistCount();panelTitle.textContent='Q&A SCOREBOARD';
 const ids=window.UMOWSeasonStore.get('formal_finalist_ids',[]),formal=window.UMOWSeasonStore.get('formal_final_scores',{}),top7=ids.map(id=>formal[id]).filter(Boolean).sort((a,b)=>b.average-a.average).slice(0,finalistCount).map(x=>x.contestantId),saved=window.UMOWSeasonStore.get('qna_final_scores',{}),rows=top7.map(id=>saved[id]).filter(Boolean).sort((a,b)=>b.average-a.average);
 host.innerHTML='<div class="challenge-scoreboard"><div class="eyebrow">GRAND FINALS • QUESTION & ANSWER • 16 JUDGES</div><h2>Q&A Scoreboard</h2><p class="score-instructions">Each contestant receives one randomly drawn judge and question. Final average = 15 simulated judge scores plus the Director score, divided by 16.</p><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>DRAWN JUDGE</th><th>TOPIC</th><th>15 JUDGES</th><th>DIRECTOR (16)</th><th>FINAL AVERAGE</th></tr></thead><tbody>'+rows.map((row,i)=>'<tr><td>'+(i+1)+'</td><td>'+escapeHTML(row.name)+'</td><td>'+escapeHTML(row.judge)+'</td><td>'+escapeHTML(row.topic)+'</td><td>'+row.judgeScores.reduce((sum,v)=>sum+v,0).toFixed(2)+'</td><td>'+Number(row.directorScore).toFixed(2)+'</td><td>'+Number(row.average).toFixed(2)+'</td></tr>').join('')+'</tbody></table></div></div>';
}

function grandFinalistCount(season=getActiveSeason()){return Number(season)>=3?10:7;}
function grandFinalistTitles(season=getActiveSeason()){
 if(Number(season)>=3)return [
  {rank:10,title:'2ND RUNNER-UP'},{rank:9,title:'1ST RUNNER-UP'},
  {rank:8,title:'MR. MANHUNT INTERNATIONAL'},{rank:7,title:'MR. GLOBAL INTERNATIONAL'},
  {rank:6,title:'MR. GRAND INTERNATIONAL'},{rank:5,title:'MR. SUPRANATIONAL'},
  {rank:4,title:'MR. INTERNATIONAL'},{rank:3,title:'MR. EARTH'},
  {rank:2,title:'MR. UNIVERSE'},{rank:1,title:'MAN OF THE WORLD'}
 ];
 return [
  {rank:7,title:'2ND RUNNER-UP'},{rank:6,title:'1ST RUNNER-UP'},
  {rank:5,title:'MR. MANHUNT INTERNATIONAL'},{rank:4,title:'MR. GRAND INTERNATIONAL'},
  {rank:3,title:'MR. SUPRANATIONAL'},{rank:2,title:'MR. INTERNATIONAL'},
  {rank:1,title:'ULTIMATE MAN OF THE WORLD'}
 ];
}


async function getSeason2ArchivedFinalists(){
 if(Number(getActiveSeason())!==2)return [];
 const progress=window.UMOWSeasonStore.get('final_placement_announcement_progress',{});
 const ids=Array.isArray(progress.orderIds)?progress.orderIds:[];
 if(!progress.complete||ids.length!==grandFinalistCount())return [];
 const people=await getContestants(),byId=new Map(people.map(person=>[person.id,person]));
 const formal=window.UMOWSeasonStore.get('formal_final_scores',{}),qna=window.UMOWSeasonStore.get('qna_final_scores',{}),swim=window.UMOWSeasonStore.get('swimwear_final_scores',{});
 return ids.map(id=>{
  const person=byId.get(id);if(!person)return null;
  const sw=swim[id],fw=formal[id],qa=qna[id];
  const avg=row=>Number.isFinite(Number(row?.average))?Number(row.average):
   (Array.isArray(row?.allScores)&&row.allScores.length===16?row.allScores.reduce((sum,v)=>sum+Number(v),0)/16:NaN);
  const swAvg=avg(sw),fwAvg=avg(fw),qaAvg=avg(qa);
  return {id,person,sw,fw,qa,swAvg,fwAvg,qaAvg,finalScore:NaN,archivedPlacement:true};
 }).filter(Boolean);
}

function getGrandFinalists(){
 const ids=window.UMOWSeasonStore.get('formal_finalist_ids',[]),formal=window.UMOWSeasonStore.get('formal_final_scores',{}),qna=window.UMOWSeasonStore.get('qna_final_scores',{}),swim=window.UMOWSeasonStore.get('swimwear_final_scores',{});
 const peoplePromise=getContestants();
 return peoplePromise.then(people=>{
  const byId=new Map(people.map(p=>[p.id,p]));
  return ids.map(id=>{const person=byId.get(id),sw=swim[id],fw=formal[id],qa=qna[id];if(!person||!sw||!fw||!qa)return null;
   const directorOf=row=>Number.isFinite(Number(row?.directorScore))?Number(row.directorScore):
    (Array.isArray(row?.allScores)&&row.allScores.length===16?Number(row.allScores[15]):NaN);
   const averageOf=row=>Number.isFinite(Number(row?.average))?Number(row.average):
    (Array.isArray(row?.allScores)&&row.allScores.length===16?row.allScores.reduce((s,v)=>s+Number(v),0)/16:NaN);
   const swDirector=directorOf(sw),fwDirector=directorOf(fw),qaDirector=directorOf(qa);
   const swAvg=averageOf(sw),fwAvg=averageOf(fw),qaAvg=averageOf(qa);
   if([swDirector,fwDirector,qaDirector,swAvg,fwAvg,qaAvg].some(v=>!Number.isFinite(v)))return null;
   return {id,person,sw,fw,qa,swDirector,fwDirector,qaDirector,swAvg,fwAvg,qaAvg,directorAverage:(swDirector+fwDirector+qaDirector)/3,finalScore:swAvg*.30+fwAvg*.30+qaAvg*.40};
  }).filter(Boolean);
 });
}
function getDirectorChoiceWinner(rows){
 const ranked=rows.slice().sort((a,b)=>b.directorAverage-a.directorAverage||b.qaDirector-a.qaDirector||b.fwDirector-a.fwDirector||b.swDirector-a.swDirector);
 const top=ranked[0];return ranked.filter(r=>Math.abs(r.directorAverage-top.directorAverage)<0.000001&&Math.abs(r.qaDirector-top.qaDirector)<0.000001&&Math.abs(r.fwDirector-top.fwDirector)<0.000001&&Math.abs(r.swDirector-top.swDirector)<0.000001);
}
async function renderDirectorChoiceAward(){
 const host=document.querySelector('.workspace-panel'),finalistCount=grandFinalistCount();panelTitle.textContent="DIRECTOR'S CHOICE AWARD";
 const qaState=window.UMOWSeasonStore.get('qna_competition_state',{});
 const rows=await getGrandFinalists();
 if(!qaState.completed||rows.length!==finalistCount){host.innerHTML='<div class="reveal-gate"><h2>Director&#39;s Choice Award</h2><p>Complete all '+finalistCount+' Q&amp;A scores first. The award uses the finalists&#39; three manual Director scores only.</p><button class="gold-button" id="openQnaForDirector">OPEN Q&amp;A</button></div>';document.getElementById('openQnaForDirector').addEventListener('click',()=>showPage('Q and A'));return;}
 const winners=getDirectorChoiceWinner(rows),winner=winners[0],winnerNames=winners.map(r=>escapeHTML(r.person.name)+' • '+escapeHTML((r.person.country||'').toUpperCase())).join('<br>'),stateKey='director_choice_award_progress';let state=window.UMOWSeasonStore.get(stateKey,{started:false,revealed:false,complete:false});
 const photo=await getFormalPhoto(winner.id),src=photo?.dataUrl||winner.person.photo||'';
 const restart=()=>{if(confirm("Restart only the Director's Choice award reveal? All scores will remain unchanged.")){window.UMOWSeasonStore.set(stateKey,{started:true,revealed:false,complete:false});renderDirectorChoiceAward();}};
 if(state.complete){host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage ceremony-finished"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">SPECIAL AWARD • GRAND FINALS</span><h2>DIRECTOR&#39;S CHOICE AWARD</h2><p>The Director&#39;s Choice Award has been presented.</p><div class="ceremony-count">'+winnerNames+'</div><button class="outline-button" id="restartDirectorChoice">RESTART AWARD REVEAL</button><button class="gold-button" id="goPlacementFromAward">PROCEED TO FINAL PLACEMENTS</button></section></div>';document.getElementById('restartDirectorChoice').addEventListener('click',restart);document.getElementById('goPlacementFromAward').addEventListener('click',()=>showPage('Placement Results'));return;}
 if(!state.started){host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE FINAL SPECIAL AWARD</span><h2>DIRECTOR&#39;S CHOICE AWARD</h2><p>Presented to one of the Top '+finalistCount+' finalists with the highest average of the Director&#39;s three manual scores from Swimwear, Formal Wear, and Q&amp;A.</p><div class="ceremony-count">DIRECTOR SCORES ONLY • 3 COMPETITIONS • TOP '+finalistCount+'</div><button class="gold-button" id="beginDirectorChoice">REVEAL DIRECTOR&#39;S CHOICE</button></section></div>';document.getElementById('beginDirectorChoice').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,revealed:false,complete:false});renderDirectorChoiceAward();});return;}
 host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage">'+(state.revealed?'<span class="ceremony-crown">♛</span><span class="ceremony-kicker">SPECIAL AWARD RECIPIENT</span><h2>DIRECTOR&#39;S CHOICE AWARDEE</h2>':'<span class="ceremony-kicker">THE FINAL SPECIAL AWARD</span><h2>AND THE DIRECTOR&#39;S CHOICE AWARD GOES TO...</h2>')+(state.revealed?'<div class="ceremony-winner-photo">'+(src?'<img src="'+src+'" alt="'+escapeHTML(winner.person.name)+'">':'')+'</div><h2>'+escapeHTML(winner.person.name)+'</h2><p>'+escapeHTML((winner.person.country||'').toUpperCase())+'</p><div class="ceremony-count">HIGHEST AVERAGE OF THREE MANUAL DIRECTOR SCORES</div><button class="gold-button" id="completeDirectorChoice">CONTINUE TO FINAL PLACEMENTS</button>':'<button class="gold-button" id="revealDirectorChoice">REVEAL THE AWARDEE</button>')+'</section></div>';
 const reveal=document.getElementById('revealDirectorChoice');if(reveal)reveal.addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,revealed:true,complete:false});renderDirectorChoiceAward();});
 const complete=document.getElementById('completeDirectorChoice');if(complete)complete.addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,revealed:true,complete:true,winnerId:winner.id});renderDirectorChoiceAward();});
}
async function renderPlacementResults(){
 const host=document.querySelector('.workspace-panel'),finalistCount=grandFinalistCount();panelTitle.textContent='FINAL PLACEMENT ANNOUNCEMENT';
 const award=window.UMOWSeasonStore.get('director_choice_award_progress',{});
 let rows=(await getGrandFinalists()).sort((a,b)=>b.finalScore-a.finalScore||b.qaAvg-a.qaAvg||b.fwAvg-a.fwAvg||b.swAvg-a.swAvg);
 const archivedPlacementKey='final_placement_announcement_progress';
 const archivedPlacement=window.UMOWSeasonStore.get(archivedPlacementKey,{});
 // Season 2 has a completed, saved seven-person placement reveal, plus all seven Q&A
 // and fifteen Formal scores. Its cloud snapshot contains only one Swimwear score row,
 // so restore the already-announced order rather than inventing or recalculating scores.
 if(Number(getActiveSeason())===2&&rows.length!==finalistCount){
  const archivedRows=await getSeason2ArchivedFinalists();
  if(archivedRows.length===finalistCount)rows=archivedRows;
 }
 if(!award.complete){host.innerHTML='<div class="reveal-gate"><h2>Final Placement Announcement</h2><p>Present the Director&#39;s Choice Award before revealing the final placements.</p><button class="gold-button" id="openDirectorChoiceFirst">OPEN DIRECTOR&#39;S CHOICE AWARD</button></div>';document.getElementById('openDirectorChoiceFirst').addEventListener('click',()=>showPage("Director's Choice Award"));return;}
 const qaState=window.UMOWSeasonStore.get('qna_competition_state',{});
 const qaRecords=window.UMOWSeasonStore.get('qna_final_scores',{});
 const validQaCount=window.UMOWSeasonStore.get('formal_finalist_ids',[]).filter(id=>qaRecords[id]&&Number.isFinite(Number(qaRecords[id].average))&&Number.isFinite(Number(qaRecords[id].directorScore))).length;
 const archivedPlacementReady=Number(getActiveSeason())===2&&archivedPlacement.complete&&Array.isArray(archivedPlacement.orderIds)&&archivedPlacement.orderIds.length===finalistCount;
 if((!qaState.completed&&validQaCount!==finalistCount&&!archivedPlacementReady)||rows.length!==finalistCount){host.innerHTML='<div class="reveal-gate"><h2>Final results are not ready</h2><p>All '+finalistCount+' Q&amp;A scores and all three stage averages are required before placements can be announced. Verified Q&amp;A scores: '+validQaCount+' / '+finalistCount+'.</p><button class="gold-button" id="openQnaFinalScores">OPEN Q&amp;A</button></div>';document.getElementById('openQnaFinalScores').addEventListener('click',()=>showPage('Q and A'));return;}
 const titles=grandFinalistTitles(),stateKey='final_placement_announcement_progress';
 let state=window.UMOWSeasonStore.get(stateKey,{started:false,index:0,revealed:false,complete:false});
 const order=titles.map(t=>rows[t.rank-1].id),photoFor=async id=>{const p=await getFormalPhoto(id);return p?.dataUrl||'';};
 const photos=await Promise.all(rows.map(async r=>({id:r.id,src:await photoFor(r.id)}))),photoMap=new Map(photos.map(p=>[p.id,p.src]));
 let stageOrderIds=Array.isArray(state.stageOrderIds)&&state.stageOrderIds.length===finalistCount?state.stageOrderIds.slice():rows.map(r=>r.id);
 if(!Array.isArray(state.stageOrderIds)||state.stageOrderIds.length!==finalistCount){for(let i=stageOrderIds.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[stageOrderIds[i],stageOrderIds[j]]=[stageOrderIds[j],stageOrderIds[i]];}state={...state,stageOrderIds};window.UMOWSeasonStore.set(stateKey,state);}
 const restart=()=>{if(confirm('Restart only the final placement reveal? All saved competition scores and results will remain unchanged.')){const stageOrder=rows.map(r=>r.id);for(let i=stageOrder.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[stageOrder[i],stageOrder[j]]=[stageOrder[j],stageOrder[i]];}window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false,orderIds:order,stageOrderIds:stageOrder});renderPlacementResults();}};
 const portraitBoard=(activeRows,finalTwoMode)=>'<section class="finalist-stage-board"><div class="finalist-stage-heading"><span class="eyebrow">'+(finalTwoMode?'THE FINAL TWO':'THE TOP '+finalistCount+' FINALISTS')+'</span><h3>'+(finalTwoMode?'TWO FINALISTS REMAIN':'ON THE GRAND FINALS STAGE')+'</h3><p>'+(finalTwoMode?'The final two titleholders will be revealed.':'As each placement is announced, that finalist leaves the active stage.')+'</p></div><div class="finalist-stage-grid '+(finalTwoMode?'final-two-grid':'')+'">'+activeRows.map(r=>'<div class="finalist-stage-card"><div class="finalist-stage-photo">'+(photoMap.get(r.id)?'<img src="'+photoMap.get(r.id)+'" alt="'+escapeHTML(r.person.name)+' formal wear portrait">':'')+'</div><strong>'+escapeHTML(r.person.name)+'</strong><small>'+escapeHTML((r.person.country||'').toUpperCase())+'</small></div>').join('')+'</div></section>';
 if(!state.started){host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE GRAND FINALS • SEASON '+getActiveSeason()+'</span><h2>FINAL PLACEMENT ANNOUNCEMENT</h2><p>The final ranking is calculated from Swimwear 30%, Formal Wear 30%, and Q&amp;A 40%. Placements are revealed from '+finalistCount+'th place through the champion. The final two remain together for the ultimate title reveal.</p><div class="ceremony-count">'+finalistCount+' FINALISTS • 3 COMPETITIONS • 100% WEIGHTED FINAL SCORE</div><button class="gold-button" id="beginFinalPlacements">BEGIN FINAL PLACEMENT REVEAL</button></section></div>';document.getElementById('beginFinalPlacements').addEventListener('click',()=>{const stageOrder=rows.map(r=>r.id);for(let i=stageOrder.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[stageOrder[i],stageOrder[j]]=[stageOrder[j],stageOrder[i]];}window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false,orderIds:order,stageOrderIds:stageOrder});renderPlacementResults();});return;}
 const ids=Array.isArray(state.orderIds)&&state.orderIds.length===finalistCount?state.orderIds:order;
 if(state.complete){const champ=rows[0],photo=photoMap.get(champ.id)||'';host.innerHTML='<div class="award-ceremony">'+portraitBoard([champ],false)+'<section class="ceremony-stage ceremony-finished"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">YOUR NEW WORLD TITLEHOLDER</span><h2>'+escapeHTML(titles.find(t=>t.rank===1)?.title||'ULTIMATE MAN OF THE WORLD')+'</h2>'+(photo?'<div class="ceremony-winner-photo"><img src="'+photo+'" alt="'+escapeHTML(champ.person.name)+'"></div>':'')+'<h2>'+escapeHTML(champ.person.name)+'</h2><p>'+escapeHTML((champ.person.country||'').toUpperCase())+'</p><div class="ceremony-count">'+(Number.isFinite(champ.finalScore)?'FINAL WEIGHTED SCORE • '+champ.finalScore.toFixed(2):'OFFICIAL ARCHIVED PLACEMENT • SEASON 2')+'</div><button class="outline-button" id="restartFinalPlacements">RESTART PLACEMENT REVEAL</button><button class="gold-button" id="openFinalsScoreboard">VIEW FINALS SCOREBOARD</button></section></div>';document.getElementById('restartFinalPlacements').addEventListener('click',restart);document.getElementById('openFinalsScoreboard').addEventListener('click',()=>showPage('Finals Scoreboard'));return;}
 const index=Math.max(0,Math.min(finalistCount-1,Number(state.index||0))),title=titles[index],row=rows.find(r=>r.id===ids[index])||rows[finalistCount-1-index];
 const eliminated=index+(state.revealed?1:0),active=rows.filter((r,i)=>i<2||(i>=2&&i<finalistCount-eliminated));
 const finalTwoOrder=rows.slice(0,2).slice().sort((a,b)=>stageOrderIds.indexOf(a.id)-stageOrderIds.indexOf(b.id));
 const board=portraitBoard(index>=finalistCount-2?finalTwoOrder:(state.revealed?active.filter(r=>r.id!==row.id):active).sort((a,b)=>stageOrderIds.indexOf(a.id)-stageOrderIds.indexOf(b.id)),index>=finalistCount-2);
 host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage">'+(state.revealed?'<span class="ceremony-crown">♛</span><span class="ceremony-kicker">OFFICIAL FINAL PLACEMENT • '+title.rank+(title.rank===1?'ST':title.rank===2?'ND':title.rank===3?'RD':'TH')+' PLACE</span><h2>'+title.title+'</h2>'+(photoMap.get(row.id)?'<div class="ceremony-winner-photo"><img src="'+photoMap.get(row.id)+'" alt="'+escapeHTML(row.person.name)+'"></div>':'')+'<h2>'+escapeHTML(row.person.name)+'</h2><p>'+escapeHTML((row.person.country||'').toUpperCase())+'</p>'+(index===finalistCount-1?'<div class="ceremony-count">'+(Number.isFinite(row.finalScore)?'FINAL WEIGHTED SCORE • '+row.finalScore.toFixed(2):'OFFICIAL ARCHIVED PLACEMENT • SEASON 2')+'</div>':'')+'<button class="gold-button" id="nextPlacement">'+(index===finalistCount-1?'CROWN THE CHAMPION':'REVEAL NEXT PLACEMENT')+'</button>':'<span class="ceremony-kicker">'+(index>=finalistCount-2?'THE FINAL TWO':'THE NEXT TITLEHOLDER')+'</span><h2>'+title.title+'</h2><p>'+(index>=finalistCount-2?'Two finalists remain on stage. The next reveal determines the final titleholder.':'The announced finalist will leave the active stage. The remaining finalists stay visible above.')+'</p><button class="gold-button" id="revealPlacement">REVEAL PLACEMENT</button>')+'</section>'+board+'<div class="ceremony-count">PLACEMENT '+(index+1)+' OF '+finalistCount+' • FINAL WEIGHTED RESULTS</div></div>';
 const reveal=document.getElementById('revealPlacement');if(reveal)reveal.addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{...state,started:true,index,revealed:true,orderIds:ids});renderPlacementResults();});
 const next=document.getElementById('nextPlacement');if(next)next.addEventListener('click',()=>{const ni=index+1;window.UMOWSeasonStore.set(stateKey,{...state,index:ni,revealed:false,complete:ni>=finalistCount,orderIds:ids});renderPlacementResults();});
}
async function renderFinalsScoreboard(){
 const host=document.querySelector('.workspace-panel');panelTitle.textContent='FINALS SCOREBOARD';
 let rows=(await getGrandFinalists()).sort((a,b)=>b.finalScore-a.finalScore||b.qaAvg-a.qaAvg||b.fwAvg-a.fwAvg||b.swAvg-a.swAvg);
 if(Number(getActiveSeason())===2&&rows.length!==grandFinalistCount())rows=await getSeason2ArchivedFinalists();
 const archived=rows.length===grandFinalistCount()&&rows.some(r=>r.archivedPlacement);
 const fmt=value=>Number.isFinite(value)?value.toFixed(2):'—';
 host.innerHTML='<div class="challenge-scoreboard"><div class="eyebrow">GRAND FINALS • '+(archived?'OFFICIAL ARCHIVED PLACEMENTS':'OFFICIAL WEIGHTED RESULTS')+'</div><h2>Finals Scoreboard</h2><p class="score-instructions">'+(archived?'Official Season 2 placement order is restored from the saved final announcement. Missing Swimwear averages are shown as —; no scores have been invented.':'Final score = Swimwear 30% + Formal Wear 30% + Q&amp;A 40%. Each stage average includes 15 simulated judges and the Director as Judge 16.')+'</p><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>COUNTRY</th><th>SWIMWEAR 30%</th><th>FORMAL 30%</th><th>Q&amp;A 40%</th><th>FINAL SCORE</th></tr></thead><tbody>'+rows.map((r,i)=>'<tr><td>'+(i+1)+'</td><td>'+escapeHTML(r.person.name)+'</td><td>'+escapeHTML((r.person.country||'').toUpperCase())+'</td><td>'+fmt(r.swAvg)+'</td><td>'+fmt(r.fwAvg)+'</td><td>'+fmt(r.qaAvg)+'</td><td><strong>'+(Number.isFinite(r.finalScore)?r.finalScore.toFixed(2):'ARCHIVED PLACEMENT')+'</strong></td></tr>').join('')+'</tbody></table></div></div>';
}
function renderFormalWearScoreboard(){
 const host=document.querySelector('.workspace-panel');panelTitle.textContent='FORMAL WEAR SCOREBOARD';
 const results=window.UMOWSeasonStore.get('formal_final_scores',{}),ids=window.UMOWSeasonStore.get('formal_finalist_ids',[]),rows=ids.map(id=>results[id]).filter(Boolean).sort((a,b)=>b.average-a.average);
 host.innerHTML='<div class="challenge-scoreboard"><div class="eyebrow">FORMAL WEAR COMPETITION • 16 JUDGES • DIRECTOR IS JUDGE 16</div><h2>Formal Wear Scoreboard</h2><p class="score-instructions">Each average is the equally weighted total of 15 simulated judges and the Director score, divided by 16.</p><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>COUNTRY</th><th>15 JUDGES</th><th>DIRECTOR (16)</th><th>FINAL AVERAGE</th></tr></thead><tbody>'+rows.map((row,i)=>'<tr><td>'+(i+1)+'</td><td>'+escapeHTML(row.name)+'</td><td>'+escapeHTML((row.country||'').toUpperCase())+'</td><td>'+row.judgeScores.reduce((s,v)=>s+v,0).toFixed(2)+'</td><td>'+Number(row.directorScore).toFixed(2)+'</td><td>'+Number(row.average).toFixed(2)+'</td></tr>').join('')+'</tbody></table></div></div>';
}
async function renderTop7Announcement(){
 const host=document.querySelector('.workspace-panel'),finalistCount=grandFinalistCount();panelTitle.textContent='TOP '+finalistCount+' ANNOUNCEMENT';
 const ids=window.UMOWSeasonStore.get('formal_finalist_ids',[]),scores=window.UMOWSeasonStore.get('formal_final_scores',{}),people=await getContestants(),byId=new Map(people.map(p=>[p.id,p]));
 const ranked=ids.map(id=>{const person=byId.get(id),record=scores[id];if(!person||!record)return null;const vals=Array.isArray(record.allScores)?record.allScores:[...(record.judgeScores||[]),record.directorScore];if(vals.length!==16||vals.some(v=>!Number.isFinite(Number(v))))return null;return {person,average:vals.reduce((sum,v)=>sum+Number(v),0)/16};}).filter(Boolean).sort((a,b)=>b.average-a.average||a.person.name.localeCompare(b.person.name));
 const stateKey='top7_announcement_progress';let state=window.UMOWSeasonStore.get(stateKey,null);
 const formalState=window.UMOWSeasonStore.get('formal_competition_state',{});
 if(!window.UMOWSeasonStore.get('top15_announcement_progress',{}).complete||!formalState.completed||ranked.length!==15){
  host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage"><span class="ceremony-crown">♛</span><h2>TOP '+finalistCount+' ANNOUNCEMENT</h2><p>Complete the Formal Wear Studio for all 15 Top 15 finalists first. The Top '+finalistCount+' are selected exclusively by their 16-judge Formal Wear averages.</p><div class="ceremony-count">'+ranked.length+' / 15 FORMAL WEAR SCORES AVAILABLE</div><button class="gold-button" id="openFormalStudioForTop7">OPEN FORMAL WEAR STUDIO</button></section></div>';
  document.getElementById('openFormalStudioForTop7').addEventListener('click',()=>showPage('Formal Wear Studio'));return;
 }
 const finalists=ranked.slice(0,finalistCount),galleryPeople=ids.map(id=>byId.get(id)).filter(Boolean);
 const shuffle=()=>{const remaining=finalists.slice(1).map(row=>row.person.id);for(let i=remaining.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[remaining[i],remaining[j]]=[remaining[j],remaining[i]];}return [finalists[0].person.id,...remaining];};
 if(!state||!state.started){host.innerHTML='<div class="award-ceremony top15-announcement"><div class="eyebrow">GRAND FINALS • FORMAL WEAR RESULTS</div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE FINAL '+finalistCount+'</span><h2>TOP '+finalistCount+' ANNOUNCEMENT</h2><p>The highest-scoring finalist will first receive the FORMAL WEAR EXCELLENCE AWARD and automatically qualify. The remaining finalists will then be revealed in random order.</p><div class="ceremony-count">15 FORMAL WEAR FINALISTS • '+finalistCount+' WILL ADVANCE</div><button class="gold-button" id="beginTop7Announcement">BEGIN TOP '+finalistCount+' ANNOUNCEMENT</button></section></div>';document.getElementById('beginTop7Announcement').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false,orderIds:shuffle()});renderTop7Announcement();});return;}
 if(!Array.isArray(state.orderIds)||state.orderIds.length!==finalistCount){state={...state,orderIds:shuffle(),index:0,revealed:false,complete:false};window.UMOWSeasonStore.set(stateKey,state);}
 const photos=await Promise.all(galleryPeople.map(async person=>({id:person.id,data:await getFormalPhoto(person.id)}))),photoMap=new Map(photos.map(x=>[x.id,x.data?.dataUrl||'']));
 const calledIds=()=>new Set(state.complete?finalists.map(x=>x.person.id):state.orderIds.slice(0,Math.min(finalistCount,Number(state.index||0)+(state.revealed?1:0))));
 const renderWaiting=called=>{const waiting=galleryPeople.filter(p=>!called.has(p.id));return '<section class="top35-waiting"><div class="top35-waiting-heading"><div><span class="eyebrow">THE WAITING ROOM</span><h3>Still waiting to be called</h3></div><strong>'+waiting.length+' / 15</strong></div><div class="top35-portrait-board">'+waiting.map(p=>'<button type="button" class="top35-board-card top15-photo-button" data-top7-waiting="'+escapeHTML(p.id)+'" aria-label="Enlarge '+escapeHTML(p.name)+' photo"><span class="top35-board-photo"></span><span>'+escapeHTML(p.name)+'</span><small>'+escapeHTML((p.country||'').toUpperCase())+'</small></button>').join('')+'</div></section>';};
 const openPhoto=(id,name)=>{const src=photoMap.get(id);if(!src)return;let box=document.getElementById('top7PhotoLightbox');if(!box){box=document.createElement('div');box.id='top7PhotoLightbox';box.className='major-photo-lightbox';box.innerHTML='<div class="major-photo-lightbox-content"><button type="button" class="major-photo-lightbox-close" aria-label="Close photo">×</button><img alt=""><p></p></div>';document.body.appendChild(box);const close=()=>box.classList.remove('open');box.querySelector('.major-photo-lightbox-close').addEventListener('click',e=>{e.preventDefault();e.stopPropagation();close();});box.addEventListener('click',e=>{if(e.target===box)close();});}box.querySelector('img').src=src;box.querySelector('img').alt=name+' formal wear photo';box.querySelector('p').textContent=name;box.classList.add('open');};
 const attachWaiting=called=>galleryPeople.filter(p=>!called.has(p.id)).forEach(p=>{const card=host.querySelector('[data-top7-waiting="'+CSS.escape(p.id)+'"]'),frame=card?.querySelector('.top35-board-photo'),src=photoMap.get(p.id);if(frame&&src){const img=document.createElement('img');img.src=src;img.alt=p.name+' formal wear photo';frame.appendChild(img);}if(card)card.addEventListener('click',()=>openPhoto(p.id,p.name));});
 const called=calledIds();
 if(state.complete){host.innerHTML='<div class="award-ceremony top15-announcement"><div class="eyebrow">GRAND FINALS • FORMAL WEAR FINALISTS</div><section class="ceremony-stage ceremony-finished"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE FINALISTS ARE COMPLETE</span><h2>WELCOME TO THE TOP '+finalistCount+'</h2><p>'+finalistCount+' finalists have advanced based exclusively on their 16-judge Formal Wear averages.</p><button class="outline-button" id="restartTop7Announcement">RESTART ANNOUNCEMENT</button></section>'+renderWaiting(called)+'</div>';attachWaiting(called);document.getElementById('restartTop7Announcement').addEventListener('click',()=>{if(confirm('Restart only the Top '+finalistCount+' announcement? Formal Wear photos and scores will remain unchanged.')){window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false,orderIds:shuffle()});renderTop7Announcement();}});return;}
 if(state.index>=finalistCount){window.UMOWSeasonStore.set(stateKey,{...state,complete:true});return renderTop7Announcement();}
 const row=finalists.find(x=>x.person.id===state.orderIds[state.index])||finalists[0],isExcellenceAward=state.index===0,progress=Math.round((state.index/finalistCount)*100);
 host.innerHTML='<div class="award-ceremony top15-announcement"><div class="eyebrow">GRAND FINALS • OFFICIAL FORMAL WEAR FINALISTS</div><div class="ceremony-progress"><span>TOP '+finalistCount+' • FINALIST '+(state.index+1)+' OF '+finalistCount+'</span><span>'+progress+'% COMPLETE</span></div><div class="ceremony-progress-track"><span style="width:'+progress+'%"></span></div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">'+(state.revealed?(isExcellenceAward?'FORMAL WEAR EXCELLENCE AWARD':'OFFICIAL TOP '+finalistCount+' FINALIST'):(isExcellenceAward?'THE HIGHEST-SCORING FINALIST':'THE NEXT FINALIST IS...'))+'</span><h2>'+(isExcellenceAward?'FORMAL WEAR EXCELLENCE AWARD':'TOP '+finalistCount+' QUALIFIER')+'</h2><div class="ceremony-title-rule"></div>'+(state.revealed?'<div class="ceremony-recipients"><article class="ceremony-recipient"><div class="ceremony-portrait" id="top7CurrentPortrait"></div><div class="ceremony-recipient-name">'+escapeHTML(row.person.name)+'</div><div class="ceremony-recipient-country">'+escapeHTML((row.person.country||'').toUpperCase())+'</div><div class="ceremony-count">OFFICIAL TOP '+finalistCount+' FINALIST</div></article></div>':'<p class="ceremony-prompt">'+(isExcellenceAward?'The highest scorer in the Formal Wear Competition will receive the special excellence award and automatically secure qualification.':'One of the remaining finalists will now be revealed in random order.')+'</p>')+'<div class="ceremony-controls">'+(state.revealed?'<button class="gold-button" id="nextTop7Reveal">'+(state.index===finalistCount-1?'FINISH TOP '+finalistCount+' ANNOUNCEMENT':'NEXT FINALIST')+'</button>':'<button class="gold-button" id="revealTop7Finalist">REVEAL FINALIST</button>')+'</div></section>'+renderWaiting(called)+'</div>';
 attachWaiting(called);
 if(state.revealed&&photoMap.get(row.person.id)){const img=document.createElement('img');img.src=photoMap.get(row.person.id);img.alt=row.person.name+' formal wear photo';document.getElementById('top7CurrentPortrait').appendChild(img);}
 document.getElementById(state.revealed?'nextTop7Reveal':'revealTop7Finalist').addEventListener('click',()=>{if(state.revealed){const next=state.index+1;window.UMOWSeasonStore.set(stateKey,next>=finalistCount?{...state,index:next,complete:true}:{...state,index:next,revealed:false});}else window.UMOWSeasonStore.set(stateKey,{...state,revealed:true});renderTop7Announcement();});
}
function renderQnaIntroduction(){
 const host=document.querySelector('.workspace-panel');
 panelTitle.textContent='QUESTION & ANSWER COMPETITION';
 host.innerHTML='<div class="swimwear-intro formalwear-intro qna-intro"><div class="eyebrow">GRAND FINALS</div><h2>THE QUESTION &amp; ANSWER COMPETITION</h2><p class="swimwear-intro-lead">Intelligence. Conviction. A voice for the world.</p><div class="swimwear-banner-frame"><img src="./qna-intro-banner.webp" alt="Ultimate Man of the World Question and Answer Competition finalists"></div><p class="swimwear-intro-copy">The finalists take the stage to express their ideas, values, and vision on the issues that shape our world. Every answer is a chance to lead with purpose.</p><button class="gold-button swimwear-enter" id="enterQnaCompetition">ENTER Q&amp;A COMPETITION</button><p class="swimwear-intro-note">OFFICIAL INTRODUCTION • MIDNIGHT NAVY &amp; GOLD</p></div>';
 document.getElementById('enterQnaCompetition').addEventListener('click',()=>showPage('Q and A'));
}
function renderFormalWearIntroduction(){
  const host=document.querySelector('.workspace-panel');
  panelTitle.textContent='FORMAL WEAR COMPETITION';
  host.innerHTML='<div class="swimwear-intro formalwear-intro"><div class="eyebrow">GRAND FINALS</div><h2>THE FORMAL WEAR COMPETITION</h2><p class="swimwear-intro-lead">Elegance. Individuality. International excellence.</p><div class="swimwear-banner-frame"><img src="./formalwear-intro-banner.png" alt="Ultimate Man of the World Formal Wear Competition official introduction banner"></div><p class="swimwear-intro-copy">Witness our finalists take the grand stage in distinctive formal creations, refined tailoring, bold colors, and individual expressions of modern pageant elegance.</p><button class="gold-button swimwear-enter" id="enterFormalWearCompetition">ENTER FORMAL WEAR COMPETITION</button><p class="swimwear-intro-note">OFFICIAL INTRODUCTION • MIDNIGHT NAVY &amp; GOLD</p></div>';
  document.getElementById('enterFormalWearCompetition').addEventListener('click',()=>showPage('Formal Wear Studio'));
}
function renderSwimwearIntroduction(){
  const host=document.querySelector('.workspace-panel');
  panelTitle.textContent='SWIMWEAR COMPETITION';
  host.innerHTML='<div class="swimwear-intro"><div class="eyebrow">SEASON '+getActiveSeason()+' • GRAND FINALS</div><h2>THE SWIMWEAR COMPETITION</h2><p class="swimwear-intro-lead">Confidence. Individuality. International excellence.</p><div class="swimwear-banner-frame"><img src="./swimwear-intro-banner.jpg" alt="Ultimate Man of the World Swimwear Competition official introduction banner"></div><p class="swimwear-intro-copy">Celebrate the contestants as they take the stage in distinctive swimwear designs, individual style, and confident pageant presence.</p><button class="gold-button swimwear-enter" id="enterSwimwearCompetition">ENTER SWIMWEAR COMPETITION</button><p class="swimwear-intro-note">OFFICIAL INTRODUCTION • MIDNIGHT NAVY &amp; GOLD</p></div>';
  document.getElementById('enterSwimwearCompetition').addEventListener('click',()=>showPage('Swimwear Studio'));
}
async function renderPeoplesChoiceAnnouncement(){
  const host=document.querySelector('.workspace-panel');
  panelTitle.textContent="PEOPLE'S CHOICE AWARD";
  const contestants=await getContestants(),votes=getPublicVotes(),scores=getPreliminaryScores();
  const rows=contestants.map(person=>{
    const averages=Array.from({length:15},(_,i)=>averageScores(scores[i]?.[person.id]||[]));
    const average=averages.every(value=>value!==null)?averages.reduce((a,b)=>a+b,0)/15:0;
    return {person,votes:Number(votes[person.id]||0),average};
  }).sort((a,b)=>b.votes-a.votes||b.average-a.average||a.person.name.localeCompare(b.person.name));
  const winner=rows[0]||null;
  const ranked=rows.filter(row=>row.votes>0);
  const stateKey='peoples_choice_announcement_progress';
  let state=window.UMOWSeasonStore.get(stateKey,{started:false,revealed:false,complete:false});
  const scoresRanked=contestants.map(person=>{
    const averages=Array.from({length:15},(_,i)=>averageScores(scores[i]?.[person.id]||[]));
    return {person,average:averages.every(value=>value!==null)?averages.reduce((a,b)=>a+b,0)/15:null};
  }).filter(row=>row.average!==null).sort((a,b)=>b.average-a.average||a.person.name.localeCompare(b.person.name));
  const topIds=new Set(scoresRanked.slice(0,35).map(row=>row.person.id));
  const isWildcard=!!winner&&!topIds.has(winner.person.id);
  if(!winner||!ranked.length){
    host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage"><span class="ceremony-crown">♛</span><h2>PEOPLE\'S CHOICE AWARD</h2><p>No public votes are available yet. Complete the preliminary challenges to generate votes.</p></section></div>';return;
  }
  if(state.complete){
    host.innerHTML='<div class="award-ceremony"><div class="eyebrow">SEASON '+getActiveSeason()+' • PEOPLE\'S CHOICE</div><section class="ceremony-stage ceremony-finished"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">AWARD PRESENTED</span><h2>PEOPLE\'S CHOICE</h2><p>'+escapeHTML(winner.person.name)+' has been officially recognized as the People\'s Choice winner with '+winner.votes.toLocaleString()+' public votes.</p><button class="outline-button" id="restartPeopleChoice">RESTART ANNOUNCEMENT</button></section></div>';
    document.getElementById('restartPeopleChoice').addEventListener('click',()=>{if(confirm('Restart only the People\'s Choice presentation? Votes and winner will remain unchanged.')){window.UMOWSeasonStore.set(stateKey,{started:true,revealed:false,complete:false});renderPeoplesChoiceAnnouncement();}});return;
  }
  if(!state.started){
    host.innerHTML='<div class="award-ceremony"><div class="eyebrow">SEASON '+getActiveSeason()+' • SPECIAL RECOGNITION</div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE PEOPLE HAVE SPOKEN</span><h2>PEOPLE\'S CHOICE AWARD</h2><p>One contestant has captured the most public votes from the entire season. The winner is determined by accumulated votes, not preliminary ranking.</p><div class="ceremony-count">'+ranked.length+' CONTESTANTS RECEIVED VOTES</div><button class="gold-button" id="beginPeopleChoice">BEGIN WINNER REVEAL</button></section></div>';
    document.getElementById('beginPeopleChoice').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,revealed:false,complete:false});renderPeoplesChoiceAnnouncement();});return;
  }
  host.innerHTML='<div class="award-ceremony"><div class="eyebrow">SEASON '+getActiveSeason()+' • SPECIAL RECOGNITION</div><div class="ceremony-progress"><span>PEOPLE\'S CHOICE AWARD</span><span>OFFICIAL VOTE RESULT</span></div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">'+(state.revealed?'THE PEOPLE HAVE SPOKEN':'AND THE WINNER IS...')+'</span><h2>PEOPLE\'S CHOICE</h2><div class="ceremony-title-rule"></div>'+(state.revealed?'<div class="ceremony-recipients"><article class="ceremony-recipient"><div class="ceremony-portrait" id="peopleChoicePortrait"></div><div class="ceremony-recipient-name">'+escapeHTML(winner.person.name)+'</div><div class="ceremony-recipient-country">'+escapeHTML((winner.person.country||'').toUpperCase())+'</div><div class="top35-average">'+winner.votes.toLocaleString()+' PUBLIC VOTES</div><div class="ceremony-kicker">'+(isWildcard?'TOP 36 WILDCARD QUALIFIER':'ALREADY QUALIFIED IN THE TOP 35')+'</div></article></div>':'<p class="ceremony-prompt">The contestant with the highest public-vote total will receive this special award.</p>')+'<div class="ceremony-controls">'+(state.revealed?'<button class="gold-button" id="finishPeopleChoice">FINISH ANNOUNCEMENT</button>':'<button class="gold-button" id="revealPeopleChoice">REVEAL PEOPLE\'S CHOICE WINNER</button>')+'</div></section></div>';
  if(state.revealed){
    if(winner.person.photo){const img=document.createElement('img');img.alt=winner.person.name;img.src=photoURL(winner.person.photo);document.getElementById('peopleChoicePortrait').appendChild(img);}
    document.getElementById('finishPeopleChoice').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{...state,complete:true});renderPeoplesChoiceAnnouncement();});
  }else{
    document.getElementById('revealPeopleChoice').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{...state,revealed:true});renderPeoplesChoiceAnnouncement();});
  }
}
async function renderTop35Announcement(){
  const host=document.querySelector('.workspace-panel');
  panelTitle.textContent='TOP 35 + PEOPLE\'S CHOICE WILDCARD';
  if(!allPreliminaryComplete()){
    host.innerHTML='<div class="award-ceremony"><div class="ceremony-stage"><span class="ceremony-kicker">THE ROAD TO THE CROWN</span><h2>TOP 35 ANNOUNCEMENT</h2><p>Complete all 15 preliminary challenges before the official Top 35 and People\'s Choice Wildcard can be revealed.</p><button class="gold-button" id="top35Challenges">OPEN PRELIMINARY CHALLENGES</button></div></div>';
    document.getElementById('top35Challenges').addEventListener('click',()=>showPage('Preliminary Challenges'));return;
  }
  const contestants=await getContestants(),scores=getPreliminaryScores(),votes=getPublicVotes();
  const ranked=contestants.map(person=>{
    const averages=Array.from({length:15},(_,i)=>averageScores(scores[i]?.[person.id]||[]));
    return {person,average:averages.every(value=>value!==null)?averages.reduce((a,b)=>a+b,0)/15:null,votes:Number(votes[person.id]||0)};
  }).filter(row=>row.average!==null).sort((a,b)=>b.average-a.average||a.person.name.localeCompare(b.person.name));
  const top35=ranked.slice(0,35),topIds=new Set(top35.map(row=>row.person.id));
  const peoplesChoice=[...ranked].sort((a,b)=>b.votes-a.votes||b.average-a.average||a.person.name.localeCompare(b.person.name))[0]||null;
  const wildcard=peoplesChoice&&!topIds.has(peoplesChoice.person.id)?peoplesChoice:null;
  const totalSteps=top35.length+(wildcard?1:0),stateKey='top35_announcement_progress';
  let state=window.UMOWSeasonStore.get(stateKey,null);
  const shuffleIds=()=>{const ids=top35.map(row=>row.person.id);for(let i=ids.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}return ids;};
  const calledCount=state?.started?Math.min(top35.length,Number(state.index||0)+(state.revealed&&Number(state.index||0)<top35.length?1:0)):0;
  const announcedIds=new Set((state?.orderIds||[]).slice(0,calledCount));
  const wildcardHasBeenCalled=!!(wildcard&&state?.started&&state.index>=top35.length&&state.revealed);
  if(wildcardHasBeenCalled) announcedIds.add(wildcard.person.id);
  if(!state||!state.started){
    host.innerHTML='<div class="award-ceremony top35-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL QUALIFIERS</div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE ROAD TO THE CROWN</span><h2>THE TOP 35</h2><p>Thirty-five contestants will qualify through their overall preliminary averages. The People\'s Choice winner will receive a wildcard only if they are not already among the Top 35.</p><div class="ceremony-count">'+top35.length+' OFFICIAL QUALIFIERS'+(wildcard?' + 1 WILDCARD':'')+'</div><button class="gold-button" id="startTop35Reveal">BEGIN THE REVEAL</button></section></div>';
    document.getElementById('startTop35Reveal').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false,orderIds:shuffleIds(),orderVersion:2});renderTop35Announcement();});return;
  }
  if(state.complete||state.index>=totalSteps){
    host.innerHTML='<div class="award-ceremony top35-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL QUALIFIERS</div><section class="ceremony-stage ceremony-finished"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE QUALIFIERS ARE COMPLETE</span><h2>WELCOME TO THE NEXT STAGE</h2><p>'+totalSteps+' contestants have secured their places. '+(wildcard?'The People\'s Choice Wildcard has completed the Top 36.':'The People\'s Choice winner was already in the Top 35, so the field remains at 35.')+'</p><button class="outline-button" id="restartTop35Reveal">RESTART ANNOUNCEMENT</button></section></div>';
    document.getElementById('restartTop35Reveal').addEventListener('click',()=>{if(confirm('Restart the Top 35 announcement from the beginning with a new randomized reveal order?')){window.UMOWSeasonStore.set(stateKey,{started:true,index:0,revealed:false,complete:false,orderIds:shuffleIds(),orderVersion:2});renderTop35Announcement();}});return;
  }
  if(!Array.isArray(state.orderIds)||state.orderIds.length!==top35.length||state.orderVersion!==2){
    state={...state,orderIds:shuffleIds(),orderVersion:2,index:0,revealed:false,complete:false};
    window.UMOWSeasonStore.set(stateKey,state);
  }
  const isWildcard=!!wildcard&&state.index===top35.length;
  const row=isWildcard?wildcard:(ranked.find(item=>item.person.id===state.orderIds[state.index])||top35[0]);
  if(!row){window.UMOWSeasonStore.set(stateKey,{...state,complete:true});renderTop35Announcement();return;}
  const rank=isWildcard?null:top35.findIndex(item=>item.person.id===row.person.id)+1;
  const progress=Math.round((state.index/totalSteps)*100);
  const waiting=contestants.filter(person=>!announcedIds.has(person.id));
  host.innerHTML='<div class="award-ceremony top35-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • '+(isWildcard?'PEOPLE\'S CHOICE WILDCARD':'TOP 35 QUALIFIERS')+'</div><div class="ceremony-progress"><span>'+(isWildcard?'WILDCARD REVEAL':'QUALIFIER '+(state.index+1)+' OF '+top35.length)+'</span><span>'+progress+'% COMPLETE</span></div><div class="ceremony-progress-track"><span style="width:'+progress+'%"></span></div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">'+(isWildcard?'THE PEOPLE HAVE SPOKEN':'OFFICIAL PRELIMINARY QUALIFIER')+'</span><h2>'+(isWildcard?'PEOPLE\'S CHOICE WILDCARD':'TOP 35 QUALIFIER')+'</h2><div class="ceremony-title-rule"></div>'+(state.revealed?'<div class="ceremony-recipients"><article class="ceremony-recipient"><div class="ceremony-portrait" id="top35Portrait"></div><div class="ceremony-recipient-name">'+escapeHTML(row.person.name)+'</div><div class="ceremony-recipient-country">'+escapeHTML((row.person.country||'').toUpperCase())+'</div><div class="top35-average">'+(isWildcard?row.votes.toLocaleString()+' PUBLIC VOTES':row.average.toFixed(2)+' PRELIMINARY AVERAGE')+'</div></article></div>':'<p class="ceremony-prompt">'+(isWildcard?'The People\'s Choice winner is about to claim the final wildcard, if not already qualified.':'The next contestant to secure a place in the Top 35 is about to be revealed!')+'</p>')+'<div class="ceremony-controls">'+(state.revealed?'<button class="gold-button" id="nextTop35">'+(state.index===totalSteps-1?'FINISH ANNOUNCEMENT':'NEXT REVEAL')+'</button>':'<button class="gold-button" id="revealTop35">REVEAL QUALIFIER</button>')+'</div></section><section class="top35-waiting"><div class="top35-waiting-heading"><div><span class="eyebrow">THE WAITING ROOM</span><h3>Still waiting to be called</h3></div><strong>'+waiting.length+' / '+contestants.length+'</strong></div><div class="top35-portrait-board">'+waiting.map(person=>'<article class="top35-board-card"><div class="top35-board-photo" data-waiting-person="'+escapeHTML(person.id)+'"></div><span>'+escapeHTML(person.name)+'</span><small>'+escapeHTML((person.country||'').toUpperCase())+'</small></article>').join('')+'</div></section><p class="ceremony-footnote">Top 35 ranking is based only on the 15-challenge preliminary average. The People\'s Choice Wildcard is added only when the overall public-vote leader is outside the Top 35.</p></div>';
  for(const person of waiting){const node=host.querySelector('[data-waiting-person="'+CSS.escape(person.id)+'"]');if(node&&person.photo){const img=document.createElement('img');img.alt=person.name;img.src=photoURL(person.photo);node.appendChild(img);}}
  if(state.revealed){
    if(row.person.photo){const img=document.createElement('img');img.alt=row.person.name;img.src=photoURL(row.person.photo);document.getElementById('top35Portrait').appendChild(img);}
    document.getElementById('nextTop35').addEventListener('click',()=>{const next=state.index+1;window.UMOWSeasonStore.set(stateKey,next>=totalSteps?{...state,index:next,complete:true}:{...state,index:next,revealed:false});renderTop35Announcement();});
  }else{
    document.getElementById('revealTop35').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{...state,revealed:true});renderTop35Announcement();});
  }
}

async function renderTop15Announcement(){
  const host=document.querySelector('.workspace-panel');
  panelTitle.textContent='TOP 15 ANNOUNCEMENT';
  const allScores=window.UMOWSeasonStore.get('swimwear_final_scores',{});
  const finalistIds=window.UMOWSeasonStore.get('swimwear_finalist_ids',[]);
  const people=await getContestants();
  const peopleById=new Map(people.map(person=>[person.id,person]));
  const ranked=finalistIds.map(id=>{
    const record=allScores[id],person=peopleById.get(id);
    if(!record||!person)return null;
    const scores=Array.isArray(record.allScores)?record.allScores:[...(record.judgeScores||[]),record.directorScore];
    if(scores.length!==16||scores.some(value=>!Number.isFinite(Number(value))))return null;
    return {person,average:scores.reduce((sum,value)=>sum+Number(value),0)/16};
  }).filter(Boolean).sort((a,b)=>b.average-a.average||a.person.name.localeCompare(b.person.name));
  const stateKey='top15_announcement_progress';
  let state=window.UMOWSeasonStore.get(stateKey,null);
  if(!allPreliminaryComplete()){
    host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage"><span class="ceremony-crown">♛</span><h2>TOP 15 ANNOUNCEMENT</h2><p>Complete the preliminary stage before the swimwear finalists can be announced.</p></section></div>';return;
  }
  if(ranked.length<15||!window.UMOWSeasonStore.get('swimwear_competition_state',{}).completed){
    host.innerHTML='<div class="award-ceremony"><section class="ceremony-stage"><span class="ceremony-crown">♛</span><h2>TOP 15 ANNOUNCEMENT</h2><p>Complete the Swimwear Studio for all qualified contestants first. The Top 15 will be selected only from their saved 16-judge Swimwear averages.</p><div class="ceremony-count">'+ranked.length+' / 15 SCORES AVAILABLE</div><button class="gold-button" id="openSwimwearStudioForTop15">OPEN SWIMWEAR STUDIO</button></section></div>';
    document.getElementById('openSwimwearStudioForTop15').addEventListener('click',()=>showPage('Swimwear Studio'));return;
  }
  const top15=ranked.slice(0,15),awardWinner=top15[0],remaining=top15.slice(1);
  const galleryPeople=finalistIds.map(id=>peopleById.get(id)).filter(Boolean);
  const shuffleIds=()=>{const ids=remaining.map(row=>row.person.id);for(let i=ids.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}return ids;};
  if(!state||!state.started){
    host.innerHTML='<div class="award-ceremony top15-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • SWIMWEAR RESULTS</div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">SPECIAL RECOGNITION</span><h2>SWIMWEAR EXCELLENCE AWARD</h2><p>Before the Top 15 announcement, we honor the contestant with the highest average from all 16 Swimwear judges. The award recipient automatically qualifies for the Top 15.</p><div class="ceremony-count">15 FINALISTS • 16 JUDGES</div><button class="gold-button" id="beginTop15Announcement">BEGIN SPECIAL AWARD</button></section></div>';
    document.getElementById('beginTop15Announcement').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,{started:true,stage:'award',awardRevealed:false,index:0,revealed:false,complete:false,orderIds:shuffleIds()});renderTop15Announcement();});return;
  }
  if(!Array.isArray(state.orderIds)||state.orderIds.length!==14){
    state={...state,orderIds:shuffleIds(),stage:'award',awardRevealed:false,index:0,revealed:false,complete:false};
    window.UMOWSeasonStore.set(stateKey,state);
  }
  const photos=await Promise.all(galleryPeople.map(async person=>({id:person.id,data:await getSwimwearPhoto(person.id)})));
  const photoMap=new Map(photos.map(item=>[item.id,item.data?.dataUrl||'']));
  const addPortrait=(node,id,alt)=>{const src=photoMap.get(id);if(node&&src){const img=document.createElement('img');img.src=src;img.alt=alt;node.appendChild(img);}};
  const calledIdsFor=(currentState)=>{
    if(currentState.complete)return new Set(top15.map(row=>row.person.id));
    if(currentState.stage==='award')return new Set(currentState.awardRevealed?[awardWinner.person.id]:[]);
    return new Set([awardWinner.person.id,...currentState.orderIds.slice(0,Math.min(14,Number(currentState.index||0)+(currentState.revealed?1:0)))]);
  };
  const renderWaiting=(calledIds)=>{
    const waiting=galleryPeople.filter(person=>!calledIds.has(person.id));
    return '<section class="top35-waiting"><div class="top35-waiting-heading"><div><span class="eyebrow">THE WAITING ROOM</span><h3>Still waiting to be called</h3></div><strong>'+waiting.length+' / '+galleryPeople.length+'</strong></div><div class="top35-portrait-board">'+waiting.map(person=>'<button type="button" class="top35-board-card top15-photo-button" data-top15-waiting="'+escapeHTML(person.id)+'" aria-label="Enlarge '+escapeHTML(person.name)+' photo"><span class="top35-board-photo"></span><span>'+escapeHTML(person.name)+'</span><small>'+escapeHTML((person.country||'').toUpperCase())+'</small></button>').join('')+'</div></section>';
  };
  const attachWaiting=(calledIds)=>{
    galleryPeople.filter(person=>!calledIds.has(person.id)).forEach(person=>{
      const node=host.querySelector('[data-top15-waiting="'+CSS.escape(person.id)+'"] .top35-board-photo');
      addPortrait(node,person.id,person.name+' swimwear photo');
      const button=host.querySelector('[data-top15-waiting="'+CSS.escape(person.id)+'"]');
      if(button)button.addEventListener('click',()=>openTop15Photo(person.id,person.name));
    });
  };
  const openTop15Photo=(id,name)=>{
    const src=photoMap.get(id);if(!src)return;
    let lightbox=document.getElementById('top15PhotoLightbox');
    if(!lightbox){lightbox=document.createElement('div');lightbox.id='top15PhotoLightbox';lightbox.className='major-photo-lightbox';lightbox.innerHTML='<div class="major-photo-lightbox-content"><button type="button" class="major-photo-lightbox-close" aria-label="Close photo">×</button><img alt=""><p></p></div>';document.body.appendChild(lightbox);const closeTop15=()=>lightbox.classList.remove('open');lightbox.querySelector('.major-photo-lightbox-close').addEventListener('click',event=>{event.preventDefault();event.stopPropagation();closeTop15();});lightbox.addEventListener('click',event=>{if(event.target===lightbox)closeTop15();});}
    lightbox.querySelector('img').src=src;lightbox.querySelector('img').alt=name+' swimwear photo';lightbox.querySelector('p').textContent=name;lightbox.classList.add('open');
  };
  if(state.complete){
    const called=calledIdsFor(state);
    host.innerHTML='<div class="award-ceremony top15-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL SWIMWEAR FINALISTS</div><section class="ceremony-stage ceremony-finished"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">THE FINALISTS ARE COMPLETE</span><h2>WELCOME TO THE TOP 15</h2><p>All 15 finalists have been officially announced. Selection was based exclusively on the average of all 16 Swimwear judges.</p><button class="outline-button" id="restartTop15Announcement">RESTART ANNOUNCEMENT</button></section>'+renderWaiting(called)+'</div>';
    attachWaiting(called);
    document.getElementById('restartTop15Announcement').addEventListener('click',()=>{if(confirm('Restart only the Top 15 announcement? Saved Swimwear scores and photos will remain unchanged.')){window.UMOWSeasonStore.set(stateKey,{started:true,stage:'award',awardRevealed:false,index:0,revealed:false,complete:false,orderIds:shuffleIds()});renderTop15Announcement();}});
    return;
  }
  if(state.stage==='award'){
    const called=calledIdsFor(state);
    host.innerHTML='<div class="award-ceremony top15-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • SPECIAL SWIMWEAR RECOGNITION</div><div class="ceremony-progress"><span>SWIMWEAR EXCELLENCE AWARD</span><span>'+(state.awardRevealed?'WINNER REVEALED':'SPECIAL AWARD')+'</span></div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">'+(state.awardRevealed?'SWIMWEAR EXCELLENCE AWARDEE':'AND THE AWARD GOES TO...')+'</span><h2>SWIMWEAR EXCELLENCE AWARD</h2><div class="ceremony-title-rule"></div>'+(state.awardRevealed?'<div class="ceremony-recipients"><article class="ceremony-recipient"><div class="ceremony-portrait" id="top15AwardPortrait"></div><div class="ceremony-recipient-name">'+escapeHTML(awardWinner.person.name)+'</div><div class="ceremony-recipient-country">'+escapeHTML((awardWinner.person.country||'').toUpperCase())+'</div><div class="ceremony-count">AUTOMATIC TOP 15 QUALIFIER</div></article></div><p>This award winner is automatically qualified for the Top 15.</p>':'<p class="ceremony-prompt">The contestant with the highest average from all 16 Swimwear judges will receive this special award and the first place in the Top 15.</p>')+'<div class="ceremony-controls">'+(state.awardRevealed?'<button class="gold-button" id="continueTop15Reveal">CONTINUE TO TOP 15</button>':'<button class="gold-button" id="revealSwimwearExcellence">REVEAL AWARD WINNER</button>')+'</div></section>'+renderWaiting(called)+'</div>';
    attachWaiting(called);
    if(state.awardRevealed)addPortrait(document.getElementById('top15AwardPortrait'),awardWinner.person.id,awardWinner.person.name+' swimwear photo');
    document.getElementById(state.awardRevealed?'continueTop15Reveal':'revealSwimwearExcellence').addEventListener('click',()=>{window.UMOWSeasonStore.set(stateKey,state.awardRevealed?{...state,stage:'top15',index:0,revealed:false}:{...state,awardRevealed:true});renderTop15Announcement();});
    return;
  }
  const calledIds=calledIdsFor(state);
  if(state.index>=14){
    window.UMOWSeasonStore.set(stateKey,{...state,complete:true});return renderTop15Announcement();
  }
  const row=remaining.find(item=>item.person.id===state.orderIds[state.index])||remaining[0];
  const progress=Math.round((state.index/14)*100);
  host.innerHTML='<div class="award-ceremony top15-announcement"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL SWIMWEAR FINALISTS</div><div class="ceremony-progress"><span>TOP 15 • FINALIST '+(state.index+2)+' OF 15</span><span>'+progress+'% COMPLETE</span></div><div class="ceremony-progress-track"><span style="width:'+progress+'%"></span></div><section class="ceremony-stage"><span class="ceremony-crown">♛</span><span class="ceremony-kicker">'+(state.revealed?'OFFICIAL TOP 15 FINALIST':'THE NEXT FINALIST IS...')+'</span><h2>TOP 15 QUALIFIER</h2><div class="ceremony-title-rule"></div>'+(state.revealed?'<div class="ceremony-recipients"><article class="ceremony-recipient"><div class="ceremony-portrait" id="top15CurrentPortrait"></div><div class="ceremony-recipient-name">'+escapeHTML(row.person.name)+'</div><div class="ceremony-recipient-country">'+escapeHTML((row.person.country||'').toUpperCase())+'</div><div class="ceremony-count">OFFICIAL TOP 15 FINALIST</div></article></div>':'<p class="ceremony-prompt">One more contestant has earned a place among the fifteen Swimwear finalists. The announcement order is randomized.</p>')+'<div class="ceremony-controls">'+(state.revealed?'<button class="gold-button" id="nextTop15Reveal">'+(state.index===13?'FINISH TOP 15 ANNOUNCEMENT':'NEXT FINALIST')+'</button>':'<button class="gold-button" id="revealTop15Finalist">REVEAL FINALIST</button>')+'</div></section>'+renderWaiting(calledIds)+'</div>';
  attachWaiting(calledIds);
  if(state.revealed)addPortrait(document.getElementById('top15CurrentPortrait'),row.person.id,row.person.name+' swimwear photo');
  document.getElementById(state.revealed?'nextTop15Reveal':'revealTop15Finalist').addEventListener('click',()=>{if(state.revealed){const next=state.index+1;window.UMOWSeasonStore.set(stateKey,next>=14?{...state,index:next,complete:true}:{...state,index:next,revealed:false});}else window.UMOWSeasonStore.set(stateKey,{...state,revealed:true});renderTop15Announcement();});
}
const descriptions = {
  'Registration':'Create and manage contestant profiles for the selected season.',
  'Contestants':'Browse, edit and organize the selected season’s contestant roster.',
  'Preliminary Challenges':'Manage the 15 official challenge titles and linked awards.',
  'Scoreboard':'Reveal the overall preliminary ranking after all 15 challenges are complete.',
  'Public Voting':'Manage public voting and the People’s Choice result.',
  'Awards Gallery':'Reveal the 30 preliminary minor awardees after all challenges are complete.',
  'Finals Night':'Control the complete Grand Finals Night sequence.',
  'Awarding Ceremony':'Prepare the opening awarding ceremony.',
  'Minor Awards Announcement':'Manage minor award announcements and recipients.',
  'Major Awards Announcement':'Manage major award announcements and recipients.',
  'Fashion Houses Announcement':'Reveal the 12 Fashion Forward Awardees after Major Awards and before the Top 35 / 36 announcement.',
  'Top 35 / 36 Announcement':'Reveal the Top 35 qualifiers and eligible People’s Choice wildcard.',
  'People\'s Choice Announcement':'Present the People’s Choice award and wildcard result.',
  'Swimwear Introduction':'Official opening presentation for the swimwear competition.',
  'Swimwear Studio':'Manage the swimwear competition gallery and contestants.',
  'Swimwear Scoreboard':'Review swimwear scores and rankings.',
  'Top 15 Announcement':'Reveal the fifteen swimwear finalists.',
  'Formal Wear Introduction':'Official opening presentation for the formal wear competition.',
  'Formal Wear Studio':'Manage formal wear photos and competition presentation.',
  'Formal Wear Scoreboard':'Review formal wear scores and rankings.',
  'Top 7 Announcement':'Reveal the season finalists advancing to Q and A.',
  'Q and A':'Present the final question and answer segment.',
  'Q and A Scoreboard':'Review Q and A scores and rankings.',
  'Placement Results':'Present final placements and titleholder results.',
  'Finals Scoreboard':'Review weighted finals averages: Swimwear 30%, Formal Wear 30%, Q and A 40%.',
  'Finalists Gallery':'View the official finalists gallery for this season.',
  'King\'s Gallery':'View the reigning titleholders and their portraits.',
  'Hall of Fame':'Explore the UMW Hall of Fame.',
  'Season\'s Archive':'Browse previous seasons without changing their saved records.',
  'Start New Season':'Create the next season while keeping previous season records separate.'
};


async function renderSeasonArchive(){
 const host=document.querySelector('.workspace-panel');panelTitle.textContent="SEASON'S ARCHIVE";
 const current=getCurrentSeason();
 const seasonButtons=Array.from({length:current},(_,i)=>current-i).map(n=>'<button type="button" class="season-archive-pick '+(n===current?'selected':'')+'" data-archive-season="'+n+'">SEASON '+n+'</button>').join('');
 host.innerHTML='<div class="season-archive-page"><header class="season-archive-heading"><span>ULTIMATE MAN OF THE WORLD • HISTORICAL COLLECTION</span><h2>SEASON’S ARCHIVE</h2><p>Select a completed season to revisit its official competition galleries.</p></header><nav class="season-archive-picker">'+seasonButtons+'</nav><div id="seasonArchiveContent"><div class="season-archive-empty">SELECT A SEASON TO VIEW ITS PHOTO ARCHIVES</div></div></div>';
 host.querySelectorAll('[data-archive-season]').forEach(button=>button.addEventListener('click',()=>{
  host.querySelectorAll('[data-archive-season]').forEach(b=>b.classList.toggle('selected',b===button));
  loadSeasonArchive(Number(button.dataset.archiveSeason));
 }));
 if(current) await loadSeasonArchive(current);
 async function loadSeasonArchive(season){
  const content=document.getElementById('seasonArchiveContent');if(!content)return;
  content.innerHTML='<div class="season-archive-empty">LOADING SEASON '+season+' ARCHIVE…</div>';
  const previous=localStorage.getItem(ACTIVE_SEASON_KEY);
  localStorage.setItem(ACTIVE_SEASON_KEY,String(season));
  try{
   const people=(await dbRequest('readonly',store=>store.index('season').getAll(season)))||[];
   const byId=new Map(people.map(p=>[p.id,p]));
   const swimIds=window.UMOWSeasonStore.get('swimwear_finalist_ids',[]);
   const formalIds=window.UMOWSeasonStore.get('formal_finalist_ids',[]);
   const swimCards=[];
   for(const id of swimIds){const person=byId.get(id);if(!person)continue;const photo=await getSwimwearPhoto(id);swimCards.push({person,photo:photo?.dataUrl||''});}
   const formalCards=[];
   for(const id of formalIds){const person=byId.get(id);if(!person)continue;const photo=await getFormalPhoto(id);formalCards.push({person,photo:photo?.dataUrl||''});}
   const grand=await getGrandFinalists();
   const grandFinalists=grand.sort((a,b)=>b.finalScore-a.finalScore||b.qaAvg-a.qaAvg||b.fwAvg-a.fwAvg||b.swAvg-a.swAvg);
   const kingCards=[];
   for(let i=0;i<grandFinalists.length;i++){
    const row=grandFinalists[i],person=row.person,key=season+'|crown-kings-photo|'+person.id;
    const [saved,formal]=await Promise.all([swimwearDBRequest('readonly',store=>store.get(key)),getFormalPhoto(person.id)]);
    kingCards.push({person,rank:i+1,photo:saved?.dataUrl||formal?.dataUrl||(person.photo?photoURL(person.photo):'')});
   }
   const titleFor=rank=>grandFinalistTitles(season).find(t=>t.rank===rank)?.title||'FINALIST';
   const photoGrid=(cards,kind)=>cards.length?'<div class="season-archive-photo-grid '+kind+'">'+cards.map((c,i)=>'<article class="season-archive-photo-card">'+(c.photo?'<img src="'+c.photo+'" alt="'+escapeHTML(c.person.name)+'">':'<div class="season-archive-no-photo">PHOTO NOT AVAILABLE</div>')+'<div><strong>'+escapeHTML(c.person.name)+'</strong><small>'+escapeHTML((c.person.country||'').toUpperCase())+'</small></div></article>').join('')+'</div>':'<p class="season-archive-empty">No saved photos found for this section.</p>';
   content.innerHTML='<div class="season-archive-season-title"><h3>SEASON '+season+'</h3><span>OFFICIAL PHOTO COLLECTION</span></div><section class="season-archive-section"><header><h3>SWIMWEAR COMPETITION</h3><span>TOP 35 / 36 • '+swimCards.length+' PHOTOS</span></header>'+photoGrid(swimCards,'swim-archive-grid')+'</section><section class="season-archive-section"><header><h3>FORMAL WEAR COMPETITION</h3><span>TOP 15 • '+formalCards.length+' PHOTOS</span></header>'+photoGrid(formalCards,'formal-archive-grid')+'</section><section class="season-archive-section"><header><h3>CROWNED KINGS</h3><span>TOP '+grandFinalistCount(season)+' • WINNER TO FINAL RUNNER-UP • '+kingCards.length+' PHOTOS</span></header>'+photoGrid(kingCards,'kings-archive-grid')+'</section>';
  }catch(error){console.error(error);content.innerHTML='<p class="season-archive-empty">Unable to load this season’s archive. Please try again.</p>';}
  finally{if(previous===null)localStorage.removeItem(ACTIVE_SEASON_KEY);else localStorage.setItem(ACTIVE_SEASON_KEY,previous);}
 }
}
async function renderFinalistsGallery(){
 const host=document.querySelector('.workspace-panel'),finalistCount=grandFinalistCount();panelTitle.textContent='FINALISTS GALLERY';
 const progress=window.UMOWSeasonStore.get('final_placement_announcement_progress',{});
 const rows=(await getGrandFinalists()).sort((a,b)=>b.finalScore-a.finalScore||b.qaAvg-a.qaAvg||b.fwAvg-a.fwAvg||b.swAvg-a.swAvg);
 if(rows.length!==finalistCount||!progress.complete){
  host.innerHTML='<div class="reveal-gate"><h2>Finalists Gallery</h2><p>Complete the Final Placement Announcement first. This archive presents 2nd place through '+(finalistCount)+'th place. The Ultimate Man of the World winner has a separate gallery.</p><button class="gold-button" id="openPlacementsForGallery">OPEN PLACEMENT RESULTS</button></div>';
  document.getElementById('openPlacementsForGallery').addEventListener('click',()=>showPage('Placement Results'));return;
 }
 const people=await getContestants(),byId=new Map(people.map(p=>[p.id,p]));
 const minor=calculateMinorAwards(people),major=majorAwardResults()?.entries||[];
 const votes=getPublicVotes(),pc=people.map(p=>({p,v:Number(votes[p.id]||0)})).sort((a,b)=>b.v-a.v)[0];
 const swimRows=Object.values(window.UMOWSeasonStore.get('swimwear_final_scores',{})).filter(x=>x&&Number.isFinite(Number(x.average))).sort((a,b)=>Number(b.average)-Number(a.average));
 const formalIds=window.UMOWSeasonStore.get('formal_finalist_ids',[]),formalScores=window.UMOWSeasonStore.get('formal_final_scores',{});
 const formalRows=formalIds.map(id=>formalScores[id]).filter(x=>x&&Number.isFinite(Number(x.average))).sort((a,b)=>Number(b.average)-Number(a.average));
 const directorRows=getDirectorChoiceWinner(rows);
 const specials=[];
 if(pc?.v>0)specials.push({id:pc.p.id,title:"PEOPLE'S CHOICE AWARDEE"});
 if(swimRows[0])specials.push({id:swimRows[0].contestantId,title:'SWIMWEAR EXCELLENCE'});
 if(formalRows[0])specials.push({id:formalRows[0].contestantId,title:'FORMAL EXCELLENCE'});
 directorRows.forEach(x=>specials.push({id:x.id,title:"DIRECTOR'S CHOICE"}));
 const awardMap=new Map();
 const addAward=(id,title)=>{if(!id||!title)return;if(!awardMap.has(id))awardMap.set(id,[]);if(!awardMap.get(id).includes(title))awardMap.get(id).push(title);};
 minor.forEach(a=>a.winners.forEach(p=>addAward(p.id,a.title)));
 major.forEach(a=>addAward(a.contestantId,a.title));
 specials.forEach(a=>addAward(a.id,a.title));
 const photoKey=id=>getActiveSeason()+'|finalist-gallery-original|'+id;
 const loadOriginal=async person=>{const saved=await swimwearDBRequest('readonly',store=>store.get(photoKey(person.id)));return saved?.dataUrl||null;};
 const cards=rows.slice(1,finalistCount);
 const cardHtml=[];
 for(let i=0;i<cards.length;i++){
  const r=cards[i],p=r.person,rank=i+2,sw=await getSwimwearPhoto(p.id),fw=await getFormalPhoto(p.id),original=await loadOriginal(p),awards=awardMap.get(p.id)||[];
  const frameClass=rank>=6?'finalist-normal-frame':'finalist-silver-frame';
  const photo=(src,label,slot)=>'<div class="finalist-gallery-photo '+frameClass+'"><div class="finalist-gallery-crown">♛</div><div class="finalist-gallery-img">'+(src?'<img src="'+src+'" alt="'+escapeHTML(p.name)+' — '+label+'">':'<span class="finalist-gallery-empty">PHOTO NOT AVAILABLE</span>')+'</div><div class="finalist-gallery-photo-label">'+label+'</div>'+(slot==='original'?'<label class="finalist-upload-control">UPLOAD / REPLACE<input type="file" accept="image/*" data-finalist-upload="'+escapeHTML(p.id)+'"></label>':'')+'</div>';
  const originalSrc=original|| (p.photo?photoURL(p.photo):'');
  cardHtml.push('<article class="finalist-profile-card"><header class="finalist-profile-banner"><span class="eyebrow">OFFICIAL FINAL PLACEMENT • '+(grandFinalistTitles().find(t=>t.rank===rank)?.title||rank+'TH PLACE')+'</span><h2>'+escapeHTML(p.name)+'</h2><p>'+escapeHTML((p.country||'').toUpperCase())+'</p></header><div class="finalist-gallery-photos">'+photo(originalSrc,'ORIGINAL PORTRAIT','original')+photo(sw?.dataUrl||'','SWIMWEAR PHOTO','swimwear')+photo(fw?.dataUrl||'','FORMAL WEAR PHOTO','formal')+'</div>'+(awards.length?'<section class="finalist-awards-strip"><span class="eyebrow">AWARDS &amp; ACHIEVEMENTS</span><div class="finalist-award-list">'+awards.map(a=>'<span class="finalist-award-pill">'+escapeHTML(a)+'</span>').join('')+'</div></section>':'')+'</article>');
 }
 host.innerHTML='<div class="finalists-archive"><div class="eyebrow">ULTIMATE MAN OF THE WORLD • SEASON '+getActiveSeason()+'</div><h2>FINALISTS GALLERY</h2><p class="score-instructions">The official finalists from 1st Runner-Up through '+(finalistCount-1)+'th Place. The reigning titleholder is celebrated separately in the King’s Gallery.</p><div class="finalists-archive-grid">'+cardHtml.join('')+'</div></div>';
 host.querySelectorAll('[data-finalist-upload]').forEach(input=>input.addEventListener('change',async event=>{
  const file=event.target.files?.[0];if(!file)return;
  if(!file.type.startsWith('image/')){alert('Please choose an image file.');return;}
  const reader=new FileReader();reader.onload=async()=>{await swimwearDBRequest('readwrite',store=>store.put({id:photoKey(input.dataset.finalistUpload),season:getActiveSeason(),contestantId:input.dataset.finalistUpload,dataUrl:reader.result,updatedAt:Date.now(),kind:'finalist-gallery-original'}));renderFinalistsGallery();};reader.readAsDataURL(file);
 }));
}


async function getFinalistArchivePortrait(id){return swimwearDBRequest('readonly',store=>store.get(getActiveSeason()+'|archive-original|'+id));}
async function saveFinalistArchivePortrait(id,dataUrl){return swimwearDBRequest('readwrite',store=>store.put({id:getActiveSeason()+'|archive-original|'+id,season:getActiveSeason(),contestantId:id,dataUrl,updatedAt:Date.now()}));}
async function renderFinalistsGallery(){
 const host=document.querySelector('.workspace-panel'),finalistCount=grandFinalistCount();panelTitle.textContent='FINALISTS GALLERY';
 const progress=window.UMOWSeasonStore.get('final_placement_announcement_progress',{});
 let rows=(await getGrandFinalists()).sort((a,b)=>b.finalScore-a.finalScore||b.qaAvg-a.qaAvg||b.fwAvg-a.fwAvg||b.swAvg-a.swAvg);
 if(Number(getActiveSeason())===2&&rows.length!==finalistCount)rows=await getSeason2ArchivedFinalists();
 if(rows.length!==finalistCount||!progress.complete){host.innerHTML='<div class="reveal-gate"><h2>Finalists Gallery</h2><p>Complete the final placement announcement first. This archive presents the runner-up placements; the champion has a separate gallery.</p><button class="gold-button" id="openPlacementsForGallery">OPEN PLACEMENT RESULTS</button></div>';document.getElementById('openPlacementsForGallery').addEventListener('click',()=>showPage('Placement Results'));return;}
 const people=await getContestants(),byId=new Map(people.map(p=>[p.id,p]));
 const awardsMinor=allPreliminaryComplete()?calculateMinorAwards(people):[];
 const major=majorAwardResults(),special=[];
 const votes=getPublicVotes(),pc=people.map(p=>({p,v:Number(votes[p.id]||0)})).sort((a,b)=>b.v-a.v)[0];
 if(pc&&pc.v>0)special.push({id:pc.p.id,title:"People's Choice"});
 const director=getDirectorChoiceWinner(rows);director.forEach(r=>special.push({id:r.id,title:"Director's Choice"}));
 const swim=Object.values(window.UMOWSeasonStore.get('swimwear_final_scores',{})).filter(x=>x&&Number.isFinite(Number(x.average))).sort((a,b)=>Number(b.average)-Number(a.average))[0];
 if(swim?.contestantId)special.push({id:swim.contestantId,title:'Swimwear Excellence'});
 const formalIds=window.UMOWSeasonStore.get('formal_finalist_ids',[]),formalScores=window.UMOWSeasonStore.get('formal_final_scores',{});
 const formal=formalIds.map(id=>formalScores[id]).filter(x=>x&&Number.isFinite(Number(x.average))).sort((a,b)=>Number(b.average)-Number(a.average))[0];
 if(formal?.contestantId)special.push({id:formal.contestantId,title:'Formal Excellence'});
 const season=Number(getActiveSeason());
 // Placement Results stores orderIds in reveal order (lowest placement first, champion last).
 // Reverse that sequence so gallery ranks run from champion (1st) to the final runner-up.
 const announcedIds=Array.isArray(progress.orderIds)&&progress.orderIds.length===finalistCount?progress.orderIds.slice().reverse():null;
 const rankedRows=announcedIds?announcedIds.map(id=>rows.find(r=>r.id===id)).filter(Boolean):rows;
 const galleryRanks=season>=3?Array.from({length:9},(_,i)=>i+2):[2,3,4,5,6,7];
 const cards=[];
 for(const rank of galleryRanks){
  const row=rankedRows[rank-1];if(!row)continue;
  const person=row.person;
  const [archive,swimPhoto,formalPhoto,archiveFormal]=await Promise.all([
   getFinalistArchivePortrait(person.id),getSwimwearPhoto(person.id),getFormalPhoto(person.id),
   swimwearDBRequest('readonly',store=>store.get(getActiveSeason()+'|archive-formal|'+person.id))
  ]);
  const minorTitles=awardsMinor.filter(a=>a.winners?.some(w=>w.id===person.id)).map(a=>a.title);
  const majorTitles=(major?.entries||[]).filter(e=>e.contestantId===person.id).map(e=>e.title);
  const specialTitles=special.filter(e=>e.id===person.id).map(e=>e.title);
  const awardTitles=[...new Set([...minorTitles,...majorTitles,...specialTitles])];
  cards.push({rank,row,person,original:person.photo?photoURL(person.photo):'',swim:swimPhoto?.dataUrl||'',formal:archiveFormal?.dataUrl||formalPhoto?.dataUrl||'',awardTitles});
 }
 const frame=(src,label,id)=>{const crowned=season>=3?id>=2&&id<=8:id>=2&&id<=5;return '<div class="finalist-archive-photo-card '+(crowned?'silver-crown-frame':'silver-plain-frame')+'">'+(crowned?'<div class="silver-crown">♛</div>':'')+'<div class="finalist-archive-image">'+(src?'<img src="'+src+'" alt="'+escapeHTML(label)+'">':'<span>PHOTO NOT YET ADDED</span>')+'</div>'+'<strong>'+label+'</strong></div>';};
 const titleFor=rank=>grandFinalistTitles(season).find(t=>t.rank===rank)?.title||rank+'TH PLACE';
 const galleryDescription=season>=3?'Seven additional crowned titleholders and two runners-up from the Grand Finals. The champion is celebrated separately in the King’s Gallery.':'Six official titleholders and runners-up from the Grand Finals. The Ultimate Man of the World champion is celebrated separately in the King’s Gallery.';
 host.innerHTML='<div class="finalists-archive"><div class="eyebrow">SEASON '+getActiveSeason()+' • OFFICIAL GRAND FINALS ARCHIVE</div><h2>FINALISTS GALLERY</h2><p class="score-instructions">'+galleryDescription+'</p><div class="finalists-archive-grid">'+cards.map(c=>'<article class="finalist-archive-card"><header class="finalist-archive-banner"><span>'+titleFor(c.rank)+'</span><h3>'+escapeHTML(c.person.name)+'</h3><small>'+escapeHTML((c.person.country||'').toUpperCase())+'</small></header><div class="finalist-archive-photos">'+frame(c.original,'ORIGINAL PORTRAIT',c.rank)+frame(c.formal,'FORMAL WEAR',c.rank)+frame(c.swim,'SWIMWEAR',c.rank)+'</div>'+(c.awardTitles.length?'<div class="finalist-awards-strip"><strong>AWARDS &amp; ACHIEVEMENTS</strong><div class="finalist-award-chips">'+c.awardTitles.map(t=>'<span>'+escapeHTML(t)+'</span>').join('')+'</div></div>':'')+'</article>').join('')+'</div></div>';
 host.querySelectorAll('.finalist-archive-image img').forEach(img=>img.addEventListener('click',()=>{
  let lightbox=document.getElementById('finalistArchiveLightbox');
  if(!lightbox){
   lightbox=document.createElement('div');lightbox.id='finalistArchiveLightbox';lightbox.className='finalist-archive-lightbox';
   lightbox.innerHTML='<button type="button" aria-label="Close enlarged photo">×</button><img alt=""><p></p>';
   document.body.appendChild(lightbox);
   const close=()=>{lightbox.hidden=true;lightbox.querySelector('img').src='';};
   lightbox.querySelector('button').addEventListener('click',close);
   lightbox.addEventListener('click',event=>{if(event.target===lightbox)close();});
  }
  lightbox.querySelector('img').src=img.src;lightbox.querySelector('img').alt=img.alt;
  lightbox.querySelector('p').textContent=img.alt;lightbox.hidden=false;
 }));
}

async function renderKingsGallery(){
 const host=document.querySelector('.workspace-panel');panelTitle.textContent="KING'S GALLERY";
 const rows=(await getGrandFinalists()).sort((a,b)=>b.finalScore-a.finalScore||b.qaAvg-a.qaAvg||b.fwAvg-a.fwAvg||b.swAvg-a.swAvg);
 if(!rows.length){host.innerHTML='<div class="reveal-gate"><h2>King’s Gallery</h2><p>Complete the Grand Finals results to display the reigning champion.</p><button class="gold-button" id="openKingFinals">OPEN FINALS SCOREBOARD</button></div>';document.getElementById('openKingFinals').addEventListener('click',()=>showPage('Finals Scoreboard'));return;}
 const champion=rows[0].person,season=getActiveSeason(),key=season+'|king-gallery-hero|'+champion.id;
 const [heroRecord,swimPhoto,formalPhoto]=await Promise.all([
  swimwearDBRequest('readonly',store=>store.get(key)),getSwimwearPhoto(champion.id),getFormalPhoto(champion.id)
 ]);
 const heroSrc=heroRecord?.dataUrl||(formalPhoto?.dataUrl|| (champion.photo?photoURL(champion.photo):''));
 const people=await getContestants(),awardsMinor=allPreliminaryComplete()?calculateMinorAwards(people):[],major=majorAwardResults(),awardTitles=[];
 awardsMinor.filter(a=>a.winners?.some(w=>w.id===champion.id)).forEach(a=>awardTitles.push(a.title));
 (major?.entries||[]).filter(e=>e.contestantId===champion.id).forEach(e=>awardTitles.push(e.title));
 const votes=getPublicVotes(),pc=people.map(p=>({p,v:Number(votes[p.id]||0)})).sort((a,b)=>b.v-a.v)[0];
 if(pc?.p.id===champion.id&&pc.v>0)awardTitles.push("People's Choice Award");
 getDirectorChoiceWinner(rows).filter(r=>r.id===champion.id).forEach(()=>awardTitles.push("Director's Choice Award"));
 const swimWinner=Object.values(window.UMOWSeasonStore.get('swimwear_final_scores',{})).filter(x=>x&&Number.isFinite(Number(x.average))).sort((a,b)=>Number(b.average)-Number(a.average))[0];
 if(swimWinner?.contestantId===champion.id)awardTitles.push('Swimwear Excellence Award');
 const formalIds=window.UMOWSeasonStore.get('formal_finalist_ids',[]),formalScores=window.UMOWSeasonStore.get('formal_final_scores',{});
 const formalWinner=formalIds.map(id=>formalScores[id]).filter(x=>x&&Number.isFinite(Number(x.average))).sort((a,b)=>Number(b.average)-Number(a.average))[0];
 if(formalWinner?.contestantId===champion.id)awardTitles.push('Formal Excellence Award');
 const uniqueAwards=[...new Set(awardTitles)];
 const photoCard=(src,label)=>'<button type="button" class="king-support-photo" data-king-photo="'+label+'">'+(src?'<img src="'+src+'" alt="'+escapeHTML(champion.name)+' — '+label+'">':'<span>PHOTO NOT AVAILABLE</span>')+'<strong>'+label+'</strong></button>';
 host.innerHTML='<div class="kings-gallery"><header class="kings-grand-banner"><span>THE CROWNED TITLEHOLDER</span><h2>KING’S GALLERY</h2><p>ULTIMATE MAN OF THE WORLD</p></header><section class="king-hero-section"><div class="king-royal-frame"><div class="king-royal-crown">♛</div><div class="king-hero-photo">'+(heroSrc?'<img id="kingHeroImage" src="'+heroSrc+'" alt="'+escapeHTML(champion.name)+' — Champion portrait">':'<span>UPLOAD CHAMPION PORTRAIT</span>')+'</div><label class="king-hero-upload">EDIT / REPLACE MAIN PORTRAIT<input type="file" id="kingHeroUpload" accept="image/*"></label></div></section><section class="king-support-gallery">'+photoCard(champion.photo?photoURL(champion.photo):'','ORIGINAL PORTRAIT')+photoCard(formalPhoto?.dataUrl||'','FORMAL WEAR')+photoCard(swimPhoto?.dataUrl||'','SWIMWEAR')+'</section><header class="king-identity-banner"><span>THE REIGNING CHAMPION</span><h2>'+escapeHTML(champion.name)+'</h2><p>'+escapeHTML((champion.country||'').toUpperCase())+'</p><div class="king-stats"><span><small>AGE</small><strong>'+escapeHTML(String(champion.age??'—'))+'</strong></span><span><small>HEIGHT</small><strong>'+escapeHTML(String(champion.height??'—'))+' cm</strong></span></div></header>'+(uniqueAwards.length?'<section class="king-awards-strip"><span>AWARDS &amp; ACHIEVEMENTS</span><div>'+uniqueAwards.map(x=>'<b>'+escapeHTML(x)+'</b>').join('')+'</div></section>':'<section class="king-awards-strip"><span>AWARDS &amp; ACHIEVEMENTS</span><p>No archived awards are recorded for this champion.</p></section>')+'</div>';
 document.getElementById('kingHeroUpload').addEventListener('change',event=>{const file=event.target.files?.[0];if(!file)return;if(!file.type.startsWith('image/')){alert('Please choose an image file.');return;}const reader=new FileReader();reader.onload=async()=>{try{const dataUrl=String(reader.result);await swimwearDBRequest('readwrite',store=>store.put({id:key,season,contestantId:champion.id,dataUrl,updatedAt:Date.now(),kind:'king-gallery-hero'}));renderKingsGallery();}catch(error){console.error(error);alert('Could not save the champion portrait.');}};reader.readAsDataURL(file);});
 host.querySelectorAll('[data-king-photo]').forEach(button=>button.addEventListener('click',()=>{const img=button.querySelector('img');if(!img)return;let box=document.getElementById('kingGalleryLightbox');if(!box){box=document.createElement('div');box.id='kingGalleryLightbox';box.className='finalist-archive-lightbox';box.innerHTML='<button type="button" aria-label="Close enlarged photo">×</button><img alt=""><p></p>';document.body.appendChild(box);const close=()=>{box.hidden=true;box.querySelector('img').src='';};box.querySelector('button').addEventListener('click',close);box.addEventListener('click',e=>{if(e.target===box)close();});}box.querySelector('img').src=img.src;box.querySelector('img').alt=img.alt;box.querySelector('p').textContent=button.dataset.kingPhoto;box.hidden=false;}));
}

async function renderCrownKingsGallery(){
 const host=document.querySelector('.workspace-panel'),finalistCount=grandFinalistCount();panelTitle.textContent='CROWNED KINGS GALLERY';
 const rows=(await getGrandFinalists()).sort((a,b)=>b.finalScore-a.finalScore||b.qaAvg-a.qaAvg||b.fwAvg-a.fwAvg||b.swAvg-a.swAvg).slice(0,finalistCount);
 if(rows.length!==finalistCount){host.innerHTML='<div class="reveal-gate"><h2>Crowned Kings Gallery</h2><p>Complete the Top '+finalistCount+' Grand Finals results first. The crowned finalists will appear here.</p><button class="gold-button" id="openCrownKingsFinals">OPEN FINALS SCOREBOARD</button></div>';document.getElementById('openCrownKingsFinals').addEventListener('click',()=>showPage('Finals Scoreboard'));return;}
 const titleFor=rank=>grandFinalistTitles().find(t=>t.rank===rank)?.title||'FINALIST';
 const cards=[];
 for(let i=0;i<rows.length;i++){
  const person=rows[i].person,rank=i+1,key=getActiveSeason()+'|crown-kings-photo|'+person.id;
  const [saved,formal]=await Promise.all([swimwearDBRequest('readonly',store=>store.get(key)),getFormalPhoto(person.id)]);
  const src=saved?.dataUrl||formal?.dataUrl||(person.photo?photoURL(person.photo):'');
  cards.push({person,rank,key,src});
 }
 host.innerHTML='<div class="crown-kings-gallery"><header class="crown-kings-heading"><span>SEASON '+getActiveSeason()+' • OFFICIAL TOP '+finalistCount+'</span><h2>CROWNED KINGS GALLERY</h2></header><section class="crown-kings-grid">'+cards.map(c=>'<article class="crown-king-card"><div class="crown-king-photo-frame"><div class="crown-king-photo">'+(c.src?'<img src="'+c.src+'" alt="'+escapeHTML(c.person.name)+'">':'<span>UPLOAD PHOTO</span>')+'</div><label class="crown-king-upload">EDIT / REPLACE PHOTO<input type="file" accept="image/*" data-crown-king-upload="'+escapeHTML(c.person.id)+'"></label></div><div class="crown-king-caption"><span>'+titleFor(c.rank)+'</span><small>'+escapeHTML((c.person.country||'').toUpperCase())+'</small><h3>'+escapeHTML(c.person.name)+'</h3></div></article>').join('')+'</section></div>';
 host.querySelectorAll('[data-crown-king-upload]').forEach(input=>input.addEventListener('change',event=>{
  const file=event.target.files?.[0];if(!file)return;if(!file.type.startsWith('image/')){alert('Please choose an image file.');return;}
  const reader=new FileReader();reader.onload=async()=>{try{const id=input.dataset.crownKingUpload,dataUrl=String(reader.result),key=getActiveSeason()+'|crown-kings-photo|'+id;await swimwearDBRequest('readwrite',store=>store.put({id:key,season:getActiveSeason(),contestantId:id,dataUrl,updatedAt:Date.now(),kind:'crown-kings-gallery-photo'}));renderCrownKingsGallery();}catch(error){console.error(error);alert('Could not save this Crowned Kings photo.');}};reader.readAsDataURL(file);
 }));
 host.querySelectorAll('.crown-king-photo img').forEach(img=>img.addEventListener('click',()=>{
  let box=document.getElementById('crownKingsLightbox');if(!box){box=document.createElement('div');box.id='crownKingsLightbox';box.className='finalist-archive-lightbox';box.innerHTML='<button type="button" aria-label="Close enlarged photo">×</button><img alt=""><p></p>';document.body.appendChild(box);const close=()=>{box.hidden=true;box.querySelector('img').src='';};box.querySelector('button').addEventListener('click',close);box.addEventListener('click',e=>{if(e.target===box)close();});}box.querySelector('img').src=img.src;box.querySelector('img').alt=img.alt;box.querySelector('p').textContent=img.alt;box.hidden=false;
 }));
}

async function renderHallOfFame(){
 const host=document.querySelector('.workspace-panel');panelTitle.textContent='HALL OF FAME';
 // Wait for the cloud snapshot before reading earlier seasons. The app UI can become
 // available before the asynchronous first-device hydration has finished.
 try{await window.UMOWCloudSync?.refresh?.();}catch(error){console.warn('Hall of Fame cloud refresh:',error);}
 const originalActive=getActiveSeason(),current=getCurrentSeason(),champions=[];
 try{
  for(let season=1;season<=current;season++){
   localStorage.setItem(ACTIVE_SEASON_KEY,String(season));
   const rows=(await getGrandFinalists()).sort((a,b)=>b.finalScore-a.finalScore||b.qaAvg-a.qaAvg||b.fwAvg-a.fwAvg||b.swAvg-a.swAvg);
   let champion=rows[0]?.person||null;
   // Legacy seasons may predate the current Director-score schema, so the strict
   // getGrandFinalists() validator can return no rows even though placements were saved.
   // In that case, recover the champion from the completed placement reveal sequence.
   if(!champion){
    const placement=window.UMOWSeasonStore.get('final_placement_announcement_progress',{});
    const placementIds=Array.isArray(placement.orderIds)?placement.orderIds:[];
    if(placement.complete&&placementIds.length){
     const people=await getContestants();
     const championId=placementIds[placementIds.length-1];
     champion=people.find(person=>person.id===championId)||null;
    }
   }
   if(!champion)continue;
   const key=season+'|king-gallery-hero|'+champion.id;
   const [saved,crownPhoto,formal]=await Promise.all([
    swimwearDBRequest('readonly',store=>store.get(key)),
    swimwearDBRequest('readonly',store=>store.get(season+'|crown-kings-photo|'+champion.id)),
    getFormalPhoto(champion.id)
   ]);
   const src=saved?.dataUrl||crownPhoto?.dataUrl||formal?.dataUrl||(champion.photo?photoURL(champion.photo):'');
   champions.push({season,champion,src});
  }
 }catch(error){console.error('Hall of Fame archive:',error);}
 finally{
  localStorage.setItem(ACTIVE_SEASON_KEY,String(originalActive));
  const selector=document.getElementById('seasonSelector');if(selector)selector.value=String(originalActive);
  document.querySelectorAll('[data-season-label]').forEach(node=>node.textContent='SEASON '+originalActive);
  const seasonNumber=document.getElementById('seasonNumber');if(seasonNumber)seasonNumber.textContent=String(originalActive).padStart(2,'0');
 }
 if(!champions.length){
  host.innerHTML='<div class="reveal-gate"><h2>Hall of Fame</h2><p>Season champions will be added here after each season’s Grand Finals results are completed.</p><button class="gold-button" id="openHallFinals">OPEN FINALS SCOREBOARD</button></div>';
  document.getElementById('openHallFinals').addEventListener('click',()=>showPage('Finals Scoreboard'));
  return;
 }
 host.innerHTML='<div class="hall-of-fame-page"><header class="hall-of-fame-heading"><span>THE LEGACY OF ULTIMATE MAN OF THE WORLD</span><h2>HALL OF FAME</h2><p>ALL SEASON CHAMPIONS</p></header><section class="hall-of-fame-grid" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px;align-items:start;">'+champions.map(item=>'<article class="hall-of-fame-card" style="min-width:0;overflow:hidden;"><div class="hall-of-fame-season" style="text-align:center;padding:16px 10px 10px;color:#d9c58a;letter-spacing:3px;font-weight:700;">SEASON '+item.season+' • GRAND FINALS CHAMPION</div><div class="hall-of-fame-photo">'+(item.src?'<img src="'+escapeHTML(item.src)+'" alt="'+escapeHTML(item.champion.name)+' — Season '+item.season+' Champion">':'<span>CHAMPION PHOTO</span>')+'</div><div class="hall-of-fame-identity"><h3>'+escapeHTML(item.champion.name)+'</h3><p>'+escapeHTML((item.champion.country||'').toUpperCase())+'</p></div></article>').join('')+'</section></div>';
 host.querySelectorAll('.hall-of-fame-photo img').forEach(img=>img.addEventListener('click',()=>{
  let box=document.getElementById('hallOfFameLightbox');
  if(!box){
   box=document.createElement('div');box.id='hallOfFameLightbox';box.className='finalist-archive-lightbox';
   box.innerHTML='<button type="button" aria-label="Close enlarged photo">×</button><img alt=""><p></p>';document.body.appendChild(box);
   const close=()=>{box.hidden=true;box.querySelector('img').src='';};
   box.querySelector('button').addEventListener('click',close);
   box.addEventListener('click',event=>{if(event.target===box)close();});
  }
  box.querySelector('img').src=img.src;box.querySelector('img').alt=img.alt;box.querySelector('p').textContent=img.alt;box.hidden=false;
 }));
}
function showPage(pageName) {
  localStorage.setItem('umow_last_open_page', pageName);
  const isHome = pageName === 'Home';
  homePage.classList.toggle('active', isHome);
  placeholder.classList.toggle('active', !isHome && pageName !== 'Registration' && pageName !== 'Contestants');
  document.getElementById('page-Registration').classList.toggle('active', pageName === 'Registration');
  document.getElementById('page-Contestants').classList.toggle('active', pageName === 'Contestants');
  if (pageName === 'Registration') resetRegistrationForm();
  if (pageName === 'Contestants') renderContestants();
  if (!isHome && pageName !== 'Registration' && pageName !== 'Contestants') {
    title.textContent = pageName;
    description.textContent = descriptions[pageName] || 'Manage this section of Ultimate Man of the World.';
    panelTitle.textContent = pageName + ' workspace';
    panelText.textContent = (descriptions[pageName] || 'This module is part of the new UMW foundation.') + ' Active workspace: Season ' + getActiveSeason() + '.';
    if (pageName === 'BDSM Competition') window.renderBDSMCompetition?.();
    if (pageName === 'Preliminary Challenges') renderPreliminaryChallenges();
    else if (pageName === 'Scoreboard') renderOverallPreliminaryScoreboard();
    else if (pageName === 'Awards Gallery') renderAwardsGallery();
    else if (pageName === 'Finalists Gallery') renderFinalistsGallery();
    else if (pageName === "King's Gallery") renderKingsGallery();
    else if (pageName === 'Crowned Kings Gallery') renderCrownKingsGallery();
    else if (pageName === 'Hall of Fame') renderHallOfFame();
    else if (pageName === 'Season\'s Archive') renderSeasonArchive();
    else if (pageName === 'Minor Awards Announcement') renderAwardCeremony('Minor');
    else if (pageName === 'Major Awards Announcement') renderAwardCeremony('Major');
    else if (pageName === 'Fashion Houses Announcement') renderFashionHouseAnnouncement();
    else if (pageName === 'Top 35 / 36 Announcement') renderTop35Announcement();
    else if (pageName === 'Public Voting') renderPublicVoting();
    else if (pageName === 'People\'s Choice Announcement') renderPeoplesChoiceAnnouncement();
    if (pageName === 'Formal Wear Introduction') renderFormalWearIntroduction();
    if (pageName === 'Swimwear Introduction') renderSwimwearIntroduction();
    else if (pageName === 'Swimwear Studio') renderSwimwearStudio();
    else if (pageName === 'Swimwear Scoreboard') renderSwimwearScoreboard();
    else if (pageName === 'Formal Wear Studio') renderFormalWearStudio();
    else if (pageName === 'Formal Wear Scoreboard') renderFormalWearScoreboard();
    else if (pageName === 'Top 7 Announcement') renderTop7Announcement();
    else if (pageName === 'Q and A Introduction') renderQnaIntroduction();
    else if (pageName === 'Q and A') renderQnaStudio();
    else if (pageName === 'Q and A Scoreboard') renderQnaScoreboard();
    else if (pageName === "Director's Choice Award") renderDirectorChoiceAward();
    else if (pageName === 'Placement Results') renderPlacementResults();
    else if (pageName === 'Finals Scoreboard') renderFinalsScoreboard();
    else if (pageName === 'Finalists Gallery') renderFinalistsGallery();
    else if (pageName === 'Top 15 Announcement') renderTop15Announcement();
    if (pageName === 'Start New Season') {
      panelText.textContent = 'Starting a new season carries over the previous season contestants while keeping every season’s scores, photos and results separate.';
      let action = document.getElementById('startSeasonAction');
      if (!action) {
        action = document.createElement('button'); action.id = 'startSeasonAction'; action.className = 'gold-button';
        action.addEventListener('click', async () => {
          const current = getCurrentSeason(), active = getActiveSeason();
          // The selected season may be newer than the persisted "current" pointer
          // (for example after cloud restore). Always advance beyond the newest of both.
          const latest = Math.max(Number(current) || 1, Number(active) || 1);
          const source = latest, target = latest + 1;
          const existing = (await dbRequest('readonly', store => store.index('season').getAll(target))) || [];
          const sourcePeople = (await dbRequest('readonly', store => store.index('season').getAll(source))) || [];
          if (!sourcePeople.length) { alert('No contestants were found in Season ' + source + '. Season ' + target + ' was not changed.'); return; }
          if (existing.length) { alert('Season ' + target + ' already has ' + existing.length + ' contestants. To avoid overwriting or duplicating data, no new season was created.'); return; }
          const prompt = 'Create Season ' + target + ' and carry over contestants from Season ' + source + '? Previous seasons will remain unchanged.';
          if (!window.confirm(prompt)) return;
          action.disabled = true; action.textContent = 'CARRYING OVER CONTESTANTS…';
          try {
            const result = await carryOverContestants(source, target);
            localStorage.setItem(CURRENT_SEASON_KEY, String(Math.max(current, target)));
            localStorage.setItem(ACTIVE_SEASON_KEY, String(target));
            await renderSeason();
            panelText.textContent = 'Season ' + target + ' is ready with ' + result.total + ' contestants. ' + result.copied + ' contestant profiles were carried over from Season ' + source + '.';
            action.textContent = 'SEASON ' + target + ' READY';
            alert('Season ' + target + ' is ready! ' + result.copied + ' contestants carried over. Names, ages, heights and portraits were preserved; countries and profile details were refreshed.');
          } catch (error) {
            console.error(error); alert('Could not carry over contestants: ' + error.message);
            action.textContent = 'CARRY OVER CONTESTANTS';
          } finally { action.disabled = false; }
        });
        document.querySelector('.workspace-panel').appendChild(action);
      }
      action.textContent = 'START NEXT SEASON / RESTORE CONTESTANTS';
      action.hidden = false;
    } else { const action = document.getElementById('startSeasonAction'); if (action) action.hidden = true; }
  }
  navButtons.forEach(button => button.classList.toggle('active', button.dataset.page === pageName));
  sidebar.classList.remove('open');
  sidebar.classList.toggle('collapsed', !isHome);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
// Delegate page navigation at document level so it remains reliable on touch
// devices even if individual sidebar buttons are re-rendered by the layout.
document.addEventListener('click', event => {
  const button = event.target.closest('[data-page]');
  if (!button) return;
  event.preventDefault();
  showPage(button.dataset.page);
}, true);
document.getElementById('menuToggle')?.addEventListener('click', () => { if (window.matchMedia('(max-width:700px)').matches) sidebar.classList.toggle('open'); else sidebar.classList.toggle('collapsed'); });

const photoInput = document.getElementById('contestantPhoto');
const photoPreview = document.getElementById('photoPreview');
const photoPlaceholder = document.getElementById('photoPlaceholder');
let selectedPhoto = null;
photoInput.addEventListener('change', () => {
  selectedPhoto = photoInput.files?.[0] || null;
  if (!selectedPhoto) return;
  if (!selectedPhoto.type.startsWith('image/')) { alert('Please select an image file.'); photoInput.value = ''; selectedPhoto = null; return; }
  const reader = new FileReader();
  reader.onload = () => { photoPreview.src = reader.result; photoPreview.hidden = false; photoPlaceholder.hidden = true; };
  reader.readAsDataURL(selectedPhoto);
});
document.getElementById('contestantName').addEventListener('input', event => {
  const start = event.target.selectionStart, end = event.target.selectionEnd;
  event.target.value = event.target.value.toLocaleUpperCase();
  event.target.setSelectionRange(start, end);
});
function resetRegistrationForm() {
  const form = document.getElementById('registrationForm');
  if (!form) return;
  form.reset(); selectedPhoto = null;
  photoPreview.removeAttribute('src'); photoPreview.hidden = true; photoPlaceholder.hidden = false;
  document.getElementById('registrationFeedback').textContent = '';
}
document.getElementById('registrationForm').addEventListener('submit', async event => {
  event.preventDefault();
  const name = document.getElementById('contestantName').value.trim().toLocaleUpperCase();
  const age = Number(document.getElementById('contestantAge').value);
  const height = Number(document.getElementById('contestantHeight').value);
  if (!selectedPhoto) { alert('Please upload the contestant photo.'); return; }
  if (age < 18 || age > 99 || height < 130 || height > 230) { alert('Please check the age and height values.'); return; }
  const existingContestants = await getContestants();
  const duplicate = findDuplicateContestantName(name, existingContestants);
  if (duplicate) { alert('DUPLICATE CONTESTANT NAME\\n\\n' + name + ' is already registered for ' + (duplicate.country || 'another country') + '. Each contestant must have a unique full name in this season.'); return; }
  if (existingContestants.length >= 110) { alert('This season has reached the maximum of 110 contestants.'); return; }
  const button = document.getElementById('registerSubmit'); button.disabled = true; button.textContent = 'SAVING CONTESTANT…';
  try {
    const profile = generateProfile();
    const assignedCountries = new Set(existingContestants.map(person => person.country).filter(Boolean));
    const availableCountries = countryPool.filter(country => !assignedCountries.has(country));
    if (!availableCountries.length) { alert('All 110 countries are already assigned in this season.'); return; }
    const country = pick(availableCountries);
    const record = { id: 's' + getActiveSeason() + '_' + Date.now() + '_' + Math.random().toString(36).slice(2,8), season: getActiveSeason(), name, age, height, country, photo: selectedPhoto, photoType: selectedPhoto.type, photoName: selectedPhoto.name, ...profile, createdAt: Date.now(), updatedAt: Date.now() };
    await saveContestant(record);
    document.getElementById('registrationFeedback').textContent = name + ' successfully registered. You can enter the next contestant.';
    resetRegistrationForm();
    document.getElementById('registrationFeedback').textContent = name + ' successfully registered. Ready for the next contestant!';
    const count = (await getContestants()).length; updateSeasonDashboard(count);
  } catch (error) {
    console.error(error);
    alert('Could not save this contestant. Your browser storage may be full. Try a smaller image file, or free up browser storage.');
  } finally { button.disabled = false; button.textContent = 'SAVE CONTESTANT & REGISTER NEXT'; }
});

function photoURL(blob) { return URL.createObjectURL(blob); }
async function renderContestants() {
  const grid = document.getElementById('contestantGrid'), empty = document.getElementById('emptyRoster');
  if (!grid) return;
  try {
    const contestants = await getContestants();
    document.getElementById('rosterCount').textContent = contestants.length + ' CONTESTANT' + (contestants.length === 1 ? '' : 'S') + ' REGISTERED';
    updateSeasonDashboard(contestants.length);
    grid.innerHTML = '';
    empty.hidden = contestants.length > 0;
    const searchInput = document.getElementById('contestantSearch');
    const clearSearch = document.getElementById('clearContestantSearch');
    const searchStatus = document.getElementById('rosterSearchStatus');
    const renderFilteredRoster = () => {
      const query = (searchInput?.value || '').trim().toLocaleLowerCase();
      const filtered = contestants.filter(person => !query || [person.name, person.country, person.occupation, person.age, person.height].some(value => String(value ?? '').toLocaleLowerCase().includes(query)));
      grid.innerHTML = '';
      filtered.forEach(person => {
        const card = document.createElement('button'); card.type = 'button'; card.className = 'contestant-card';
        const url = photoURL(person.photo);
        card.innerHTML = '<span class="contestant-card-photo"><img src="' + url + '" alt=""></span><span class="contestant-card-info"><strong>' + escapeHTML(person.name) + '</strong><small>' + escapeHTML(person.age) + ' YEARS OLD • ' + escapeHTML(person.height) + ' CM</small><small>' + escapeHTML((person.country || 'COUNTRY PENDING').toLocaleUpperCase()) + '</small><em>' + escapeHTML(person.occupation) + '</em></span>';
        card.addEventListener('click', () => openProfile(person.id));
        grid.appendChild(card);
      });
      if (searchStatus) searchStatus.textContent = query ? (filtered.length ? 'SHOWING ' + filtered.length + ' OF ' + contestants.length + ' CONTESTANTS' : 'NO CONTESTANTS FOUND FOR "' + searchInput.value.trim() + '"') : '';
      if (clearSearch) clearSearch.hidden = !query;
    };
    if (searchInput && !searchInput.dataset.bound) {
      searchInput.addEventListener('input', renderFilteredRoster);
      clearSearch?.addEventListener('click', () => { searchInput.value = ''; renderFilteredRoster(); searchInput.focus(); });
      searchInput.dataset.bound = 'true';
    }
    renderFilteredRoster();
  } catch (error) { console.error(error); grid.innerHTML = '<p class="form-feedback">Unable to load contestant records in this browser.</p>'; }
}
async function openProfile(id) {
  const people = await getContestants(), person = people.find(item => item.id === id);
  if (!person) return;
  const url = photoURL(person.photo);
  document.getElementById('profileModalContent').innerHTML = '<div class="profile-detail"><img class="profile-detail-photo" src="' + url + '" alt=""><div class="profile-detail-info"><div class="eyebrow">OFFICIAL CONTESTANT • SEASON ' + person.season + '</div><h2 id="profileModalName">' + escapeHTML(person.name) + '</h2><p class="profile-meta">' + escapeHTML(person.age) + ' YEARS OLD &nbsp;•&nbsp; ' + escapeHTML(person.height) + ' CM &nbsp;•&nbsp; ' + escapeHTML(person.country || 'COUNTRY PENDING') + '</p><div class="profile-detail-section"><span>OCCUPATION</span><b>' + escapeHTML(person.occupation) + '</b></div><div class="profile-detail-section"><span>MANTRA IN LIFE</span><p>“' + escapeHTML(person.mantra) + '”</p></div><div class="profile-detail-section"><span>ACHIEVEMENTS</span><ul>' + person.achievements.map(item => '<li>' + escapeHTML(item) + '</li>').join('') + '</ul></div><div class="profile-detail-section"><span>HOBBIES</span><p>' + person.hobbies.map(escapeHTML).join(' • ') + '</p></div><div class="profile-actions"><button class="gold-button" id="editProfileButton">EDIT PROFILE</button><button class="danger-button" id="deleteProfileButton">DELETE CONTESTANT</button></div></div></div>';
  document.getElementById('profileModal').classList.add('open');
  document.getElementById('profileModal').setAttribute('aria-hidden','false');
  document.getElementById('editProfileButton').addEventListener('click', () => editProfile(person.id));
  document.getElementById('deleteProfileButton').addEventListener('click', async () => {
    if (!confirm('Delete ' + person.name + '? This removes this contestant profile and original photo from this browser for this season.')) return;
    await deleteContestant(person.id); closeProfile(); renderContestants();
  });
}
async function editProfile(id) {
  const people = await getContestants(), person = people.find(item => item.id === id);
  if (!person) return;
  const url = photoURL(person.photo);
  document.getElementById('profileModalContent').innerHTML = '<form id="editContestantForm" class="edit-profile-form"><div class="eyebrow">EDIT CONTESTANT PROFILE</div><img class="edit-photo-preview" src="' + url + '" alt=""><label class="field-label">REPLACE PHOTO (OPTIONAL)</label><input id="editPhoto" type="file" accept="image/*"><div class="field-label">COUNTRY</div><div class="form-input" aria-readonly="true">' + escapeHTML(person.country || 'COUNTRY PENDING') + '</div><label class="field-label">FULL NAME</label><input class="form-input name-input" id="editName" required value="' + escapeHTML(person.name) + '"><div class="field-pair"><div><label class="field-label">AGE</label><input class="form-input" id="editAge" type="number" min="18" max="99" required value="' + person.age + '"></div><div><label class="field-label">HEIGHT (CM)</label><input class="form-input" id="editHeight" type="number" min="130" max="230" required value="' + person.height + '"></div></div><label class="field-label">OCCUPATION</label><input class="form-input" id="editOccupation" required value="' + escapeHTML(person.occupation) + '"><label class="field-label">MANTRA IN LIFE</label><textarea class="form-input" id="editMantra" required>' + escapeHTML(person.mantra) + '</textarea><label class="field-label">ACHIEVEMENTS (ONE PER LINE)</label><textarea class="form-input" id="editAchievements" required>' + escapeHTML(person.achievements.join('\n')) + '</textarea><label class="field-label">HOBBIES (ONE PER LINE)</label><textarea class="form-input" id="editHobbies" required>' + escapeHTML(person.hobbies.join('\n')) + '</textarea><div class="profile-actions"><button class="gold-button" type="submit">SAVE PROFILE</button><button class="outline-button" type="button" id="cancelEdit">CANCEL</button></div></form>';
  document.getElementById('editName').addEventListener('input', event => event.target.value = event.target.value.toLocaleUpperCase());
  document.getElementById('editPhoto').addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { alert('Please choose an image file.'); event.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => {
      const preview = document.querySelector('.edit-photo-preview');
      if (preview) preview.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  document.getElementById('cancelEdit').addEventListener('click', () => openProfile(id));
  document.getElementById('editContestantForm').addEventListener('submit', async event => {
    event.preventDefault();
    const newPhoto = document.getElementById('editPhoto').files[0];
    const editedName = document.getElementById('editName').value.trim().toLocaleUpperCase();
    const duplicate = findDuplicateContestantName(editedName, await getContestants(), person.id);
    if (duplicate) { alert('DUPLICATE CONTESTANT NAME\\n\\n' + editedName + ' is already registered. Please use a unique full name.'); return; }
    const updated = { ...person, name: editedName, age: Number(document.getElementById('editAge').value), height: Number(document.getElementById('editHeight').value), occupation: document.getElementById('editOccupation').value.trim(), mantra: document.getElementById('editMantra').value.trim(), achievements: document.getElementById('editAchievements').value.split('\n').map(x=>x.trim()).filter(Boolean), hobbies: document.getElementById('editHobbies').value.split('\n').map(x=>x.trim()).filter(Boolean), updatedAt: Date.now() };
    if (newPhoto) updated.photo = newPhoto;
    await saveContestant(updated); await openProfile(id); await renderContestants();
  });
}
function closeProfile() {
  const modal = document.getElementById('profileModal');
  modal.classList.remove('open'); modal.setAttribute('aria-hidden','true');
  document.getElementById('profileModalContent').innerHTML = '';
}
document.querySelectorAll('[data-close-profile]').forEach(button => button.addEventListener('click', closeProfile));
const LAST_PAGE_KEY = 'umow_last_open_page';
async function waitForCloudInitialization() {
  if (!window.UMOWCloudSync) return;
  if (window.UMOWCloudSync.initialized) return;
  await new Promise(resolve => {
    const done = () => resolve();
    window.addEventListener('umow-sync-initialized', done, { once: true });
    // Start explicitly as well as listening for the auth event. start() is guarded
    // against duplicate concurrent initialization.
    window.UMOWCloudSync.start().catch(error => {
      console.warn('UMW cloud initialization:', error);
      resolve();
    });
  });
}
// Cloud authentication can finish after the first local render. Refresh the
// season selector, dashboard counts, and current section after every completed
// sync initialization (including the later authenticated start).
window.addEventListener('umow-sync-initialized', async () => {
  try {
    await renderSeason();
    const active = document.querySelector('.page.active');
    if (active?.id === 'page-Contestants') await renderContestants();
  } catch (error) {
    console.error('UMW post-sync refresh:', error);
  }
});
(async () => {
  await waitForCloudInitialization();
  await renderSeason();
  const validPageNames = new Set(navButtons.map(button => button.dataset.page));
  const savedPageName = localStorage.getItem(LAST_PAGE_KEY);
  if (savedPageName && validPageNames.has(savedPageName)) showPage(savedPageName);
})();

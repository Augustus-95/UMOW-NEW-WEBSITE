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
const DB_VERSION = 1;
function openContestantDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('contestants')) {
        const store = db.createObjectStore('contestants', { keyPath: 'id' });
        store.createIndex('season', 'season', { unique: false });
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
  const all = (await dbRequest('readonly', store => store.index('season').getAll(getActiveSeason()))) || [];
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
  return all.sort((a,b) => String(a.country || '').localeCompare(String(b.country || ''), undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name));
}
async function saveContestant(record) { return dbRequest('readwrite', store => store.put(record)); }
async function deleteContestant(id) { return dbRequest('readwrite', store => store.delete(id)); }

const occupations = ['Singer','Dancer','Entertainer','Actor','Teacher','Doctor','Soldier','Pilot','Model','Entrepreneur','Athlete','Chef','Architect','Engineer','Photographer','Musician','Firefighter','Police Officer','Lawyer','Fitness Coach','TV Host','Fashion Designer','Software Developer','Marine Biologist','Professional Swimmer','Businessman'];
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
function getPreliminaryConfig() {
  const saved = window.UMOWSeasonStore.get('preliminary_config', null);
  return preliminaryDefaults.map((item,index) => ({ index, name: saved?.[index]?.name || item[0], defaultAward: item[1] }));
}
function setPreliminaryConfig(config) { window.UMOWSeasonStore.set('preliminary_config', config.map(item => ({name:item.name}))); }
function awardTitleFor(challenge) {
  const name = challenge.name.trim().replace(/\\s+/g,' ');
  if (!name) return 'Award title will appear here';
  const special = {
    0:'Best Introduction Award',1:'Best Duo Chemistry Award',2:'Best Trio Performance Award',3:'Best Quartet Performance Award',
    4:'Best Group Presentation Award',5:'Best Public Speaker Award',6:'Endurance Excellence Award',
    7:'Calvin Klein Model of the Year',8:'Couture Runway Excellence Award',9:'Best Commercial Performance Award',
    10:'Cultural Couture Excellence Award',11:'Best Facial Features Award',12:'Best Acting Performance Award',
    13:'General Knowledge Excellence Award',14:'Leadership Excellence Award'
  };
  const defaultName = preliminaryDefaults[challenge.index][0];
  return name === defaultName ? preliminaryDefaults[challenge.index][1] : 'Best ' + name.replace(/Challenge|Showcase/gi,'').trim() + ' Award';
}
function getPreliminaryScores() { return window.UMOWSeasonStore.get('preliminary_scores', {}); }
function setPreliminaryScores(scores) { window.UMOWSeasonStore.set('preliminary_scores', scores); }
function averageScores(scores) {
  const valid = (scores || []).map(Number).filter(value => Number.isFinite(value) && value >= 0 && value <= 100);
  return valid.length ? valid.reduce((sum,value)=>sum+value,0)/valid.length : null;
}
async function renderPreliminaryChallenges() {
  const config=getPreliminaryConfig();
  panelTitle.textContent='PRELIMINARY CHALLENGES';
  panelText.textContent='Edit challenge titles below. Each linked award title updates automatically when its challenge name changes.';
  const host=document.querySelector('.workspace-panel');
  host.innerHTML='<div class="prelim-manager"><div class="prelim-intro"><span class="eyebrow">SEASON '+getActiveSeason()+' • 15 OFFICIAL EVENTS</span><h2>Preliminary Challenge Lineup</h2><p>Rename any challenge and its award title will update instantly. Changes are saved to this season only.</p></div><div class="challenge-list">'+config.map(item=>'<article class="challenge-edit-card" data-challenge="'+item.index+'"><div class="challenge-number">'+String(item.index+1).padStart(2,'0')+'</div><div class="challenge-edit-fields"><label>CHALLENGE TITLE<input class="form-input challenge-name-input" data-index="'+item.index+'" value="'+escapeHTML(item.name)+'"></label><div class="linked-award"><span>LINKED AWARD TITLE</span><strong data-award-for="'+item.index+'">'+escapeHTML(awardTitleFor(item))+'</strong></div></div><button class="outline-button challenge-score-link" data-open-score="'+item.index+'">OPEN SCOREBOARD</button></article>').join('')+'</div><div class="prelim-footer"><span>15 CHALLENGES • 15 JUDGES PER CHALLENGE</span><button class="gold-button" id="saveChallengeNames">SAVE CHALLENGE NAMES</button></div><p class="form-feedback" id="challengeSaveStatus" role="status"></p></div>';
  host.querySelectorAll('.challenge-name-input').forEach(input=>input.addEventListener('input',()=>{
    const item={index:Number(input.dataset.index),name:input.value};
    const award=host.querySelector('[data-award-for="'+item.index+'"]');
    if(award) award.textContent=awardTitleFor(item);
  }));
  host.querySelectorAll('[data-open-score]').forEach(button=>button.addEventListener('click',()=>renderChallengeScoreboard(Number(button.dataset.openScore))));
  document.getElementById('saveChallengeNames').addEventListener('click',()=>{
    const names=[...host.querySelectorAll('.challenge-name-input')].map(input=>({name:input.value.trim()}));
    if(names.some(item=>!item.name)){alert('Please enter a title for all 15 challenges.');return;}
    setPreliminaryConfig(names);
    document.getElementById('challengeSaveStatus').textContent='Challenge titles saved for Season '+getActiveSeason()+'. Linked award titles are updated.';
    renderPreliminaryChallenges();
  });
}
async function renderChallengeScoreboard(challengeIndex) {
  const config=getPreliminaryConfig(), challenge=config[challengeIndex];
  if(!challenge) return;
  const people=await getContestants(), scores=getPreliminaryScores();
  const challengeScores=scores[challengeIndex]||{};
  const rows=people.map(person=>({person,values:challengeScores[person.id]||Array(15).fill(''),average:averageScores(challengeScores[person.id]||[])})).sort((a,b)=>(b.average??-1)-(a.average??-1)||a.person.name.localeCompare(b.person.name));
  const host=document.querySelector('.workspace-panel');
  host.innerHTML='<div class="challenge-scoreboard"><button class="outline-button" id="backToChallenges">← ALL CHALLENGES</button><div class="eyebrow">PRELIMINARY SCOREBOARD • CHALLENGE '+(challengeIndex+1)+'</div><h2>'+escapeHTML(challenge.name)+'</h2><div class="score-award"><span>LINKED AWARD</span><strong>'+escapeHTML(awardTitleFor(challenge))+'</strong></div><p class="score-instructions">Enter each of the 15 judges’ scores (0–100) for every contestant. The challenge average is calculated automatically from the scores entered.</p><div class="score-table-wrap"><table class="score-table"><thead><tr><th>RANK</th><th>CONTESTANT</th><th>COUNTRY</th><th>JUDGES ENTERED</th><th>AVERAGE</th><th>SCORE ENTRY</th></tr></thead><tbody>'+rows.map((row,index)=>'<tr><td>'+(row.average===null?'—':index+1)+'</td><td>'+escapeHTML(row.person.name)+'</td><td>'+escapeHTML((row.person.country||'').toLocaleUpperCase())+'</td><td>'+((row.values||[]).filter(v=>v!==''&&v!==null&&Number.isFinite(Number(v))).length)+'/15</td><td>'+(row.average===null?'—':row.average.toFixed(2))+'</td><td><button class="outline-button score-entry-toggle" data-score-person="'+escapeHTML(row.person.id)+'">ENTER SCORES</button></td></tr><tr class="judge-entry-row" id="judge-row-'+escapeHTML(row.person.id)+'" hidden><td colspan="6"><div class="judge-score-grid">'+Array.from({length:15},(_,j)=>'<label>JUDGE '+String(j+1).padStart(2,'0')+'<input class="form-input judge-score-input" type="number" min="0" max="100" step="0.01" data-person="'+escapeHTML(row.person.id)+'" data-judge="'+j+'" value="'+(row.values[j]??'')+'" placeholder="0–100"></label>').join('')+'</div><div class="judge-entry-actions"><button class="gold-button save-judge-scores" data-person="'+escapeHTML(row.person.id)+'">SAVE 15 JUDGES’ SCORES</button></div></td></tr>').join('')+'</tbody></table></div><p class="form-feedback" id="scoreSaveStatus" role="status"></p></div>';
  document.getElementById('backToChallenges').addEventListener('click',renderPreliminaryChallenges);
  host.querySelectorAll('.score-entry-toggle').forEach(button=>button.addEventListener('click',()=>{const row=document.getElementById('judge-row-'+CSS.escape(button.dataset.scorePerson));row.hidden=!row.hidden;}));
  host.querySelectorAll('.save-judge-scores').forEach(button=>button.addEventListener('click',()=>{
    const personId=button.dataset.person;
    const inputs=[...host.querySelectorAll('.judge-score-input[data-person="'+CSS.escape(personId)+'"]')];
    const values=inputs.map(input=>input.value===''?'':Number(input.value));
    if(values.some(value=>value!==''&&(!Number.isFinite(value)||value<0||value>100))){alert('Each judge score must be from 0 to 100.');return;}
    const allScores=getPreliminaryScores();
    if(!allScores[challengeIndex]) allScores[challengeIndex]={};
    allScores[challengeIndex][personId]=values;
    setPreliminaryScores(allScores);
    const status=document.getElementById('scoreSaveStatus');
    if(status) status.textContent='Scores saved for this contestant.';
    renderChallengeScoreboard(challengeIndex);
  }));
}

const descriptions = {
  'Registration':'Create and manage contestant profiles for the selected season.',
  'Contestants':'Browse, edit and organize the selected season’s contestant roster.',
  'Preliminary Challenges':'Manage the 15 official challenge titles and linked awards.',
  'Scoreboard':'Open an individual scoreboard for each of the 15 preliminary challenges.',
  'Public Voting':'Manage public voting and the People’s Choice result.',
  'Awards Gallery':'Browse and organize minor, major and special award galleries.',
  'Finals Night':'Control the complete Grand Finals Night sequence.',
  'Awarding Ceremony':'Prepare the opening awarding ceremony.',
  'Minor Awards Announcement':'Manage minor award announcements and recipients.',
  'Major Awards Announcement':'Manage major award announcements and recipients.',
  'Top 35 / 36 Announcement':'Reveal the Top 35 qualifiers and eligible People’s Choice wildcard.',
  'People\'s Choice Announcement':'Present the People’s Choice award and wildcard result.',
  'Swimwear Studio':'Manage the swimwear competition gallery and contestants.',
  'Swimwear Scoreboard':'Review swimwear scores and rankings.',
  'Top 15 Announcement':'Reveal the fifteen swimwear finalists.',
  'Formal Wear Studio':'Manage formal wear photos and competition presentation.',
  'Formal Wear Scoreboard':'Review formal wear scores and rankings.',
  'Top 7 Announcement':'Reveal the seven finalists advancing to Q and A.',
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
function showPage(pageName) {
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
    if (pageName === 'Preliminary Challenges') renderPreliminaryChallenges();
    else if (pageName === 'Scoreboard') renderPreliminaryChallenges();
    if (pageName === 'Start New Season') {
      panelText.textContent = 'Latest season: Season ' + getCurrentSeason() + '. Starting the next season creates a separate workspace. Previous season records remain untouched.';
      let action = document.getElementById('startSeasonAction');
      if (!action) {
        action = document.createElement('button'); action.id = 'startSeasonAction'; action.className = 'gold-button'; action.textContent = 'START NEXT SEASON';
        action.addEventListener('click', () => { const next = getCurrentSeason() + 1; if (window.confirm('Create Season ' + next + '? Previous seasons will remain unchanged.')) { localStorage.setItem(CURRENT_SEASON_KEY, String(next)); localStorage.setItem(ACTIVE_SEASON_KEY, String(next)); renderSeason(); showPage('Start New Season'); } });
        document.querySelector('.workspace-panel').appendChild(action);
      }
      action.hidden = false;
    } else { const action = document.getElementById('startSeasonAction'); if (action) action.hidden = true; }
  }
  navButtons.forEach(button => button.classList.toggle('active', button.dataset.page === pageName));
  sidebar.classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
navButtons.forEach(button => button.addEventListener('click', event => { event.preventDefault(); showPage(button.dataset.page); }));
document.getElementById('menuToggle')?.addEventListener('click', () => sidebar.classList.toggle('open'));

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
    contestants.forEach(person => {
      const card = document.createElement('button'); card.type = 'button'; card.className = 'contestant-card';
      const url = photoURL(person.photo);
      card.innerHTML = '<span class="contestant-card-photo"><img src="' + url + '" alt=""></span><span class="contestant-card-info"><strong>' + escapeHTML(person.name) + '</strong><small>' + escapeHTML(person.age) + ' YEARS OLD • ' + escapeHTML(person.height) + ' CM</small><small>' + escapeHTML((person.country || 'COUNTRY PENDING').toLocaleUpperCase()) + '</small><em>' + escapeHTML(person.occupation) + '</em></span>';
      card.addEventListener('click', () => openProfile(person.id));
      grid.appendChild(card);
    });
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
    const updated = { ...person, name: document.getElementById('editName').value.trim().toLocaleUpperCase(), age: Number(document.getElementById('editAge').value), height: Number(document.getElementById('editHeight').value), occupation: document.getElementById('editOccupation').value.trim(), mantra: document.getElementById('editMantra').value.trim(), achievements: document.getElementById('editAchievements').value.split('\n').map(x=>x.trim()).filter(Boolean), hobbies: document.getElementById('editHobbies').value.split('\n').map(x=>x.trim()).filter(Boolean), updatedAt: Date.now() };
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
renderSeason();

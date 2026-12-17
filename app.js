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
function getActiveSeason() {
  return Math.min(readSeason(ACTIVE_SEASON_KEY, getCurrentSeason()), getCurrentSeason());
}
function seasonStorageKey(name, season = getActiveSeason()) {
  return 'umow_season_' + season + '_' + name;
}

// All future contestant, score, photo, voting and award modules must use this
// season-scoped store instead of writing shared, unscoped localStorage keys.
window.UMOWSeasonStore = {
  get season() { return getActiveSeason(); },
  get(key, fallback = null) {
    const value = localStorage.getItem(seasonStorageKey(key));
    if (value === null) return fallback;
    try { return JSON.parse(value); } catch { return value; }
  },
  set(key, value) {
    localStorage.setItem(seasonStorageKey(key), JSON.stringify(value));
  },
  remove(key) { localStorage.removeItem(seasonStorageKey(key)); },
  key(key) { return seasonStorageKey(key); }
};

function renderSeason() {
  const current = getCurrentSeason();
  const active = getActiveSeason();
  const selector = document.getElementById('seasonSelector');
  if (selector) {
    selector.innerHTML = '';
    for (let i = 1; i <= current; i++) {
      const option = document.createElement('option');
      option.value = String(i);
      option.textContent = 'SEASON ' + i;
      selector.appendChild(option);
    }
    selector.value = String(active);
  }
  document.querySelectorAll('[data-season-label]').forEach(node => {
    node.textContent = 'SEASON ' + active;
  });
  const seasonNumber = document.getElementById('seasonNumber');
  if (seasonNumber) seasonNumber.textContent = String(active).padStart(2, '0');
  const count = document.getElementById('contestantCount');
  if (count) {
    const contestants = window.UMOWSeasonStore.get('contestants', []);
    count.textContent = Array.isArray(contestants) ? String(contestants.length) : '0';
  }
}
renderSeason();

document.getElementById('seasonSelector')?.addEventListener('change', event => {
  const selected = Number.parseInt(event.target.value, 10);
  if (Number.isInteger(selected) && selected > 0 && selected <= getCurrentSeason()) {
    localStorage.setItem(ACTIVE_SEASON_KEY, String(selected));
    renderSeason();
    const activePage = document.querySelector('.page.active');
    if (activePage?.id === 'page-placeholder') showPage(title.textContent);
  }
});

const descriptions = {
  'Registration':'Create and manage contestant profiles for the selected season.',
  'Contestants':'Browse, edit and organize the selected season’s contestant roster.',
  'Preliminary Challenges':'Manage the 15 preliminary challenges and judging panels.',
  'Scoreboard':'Review challenge averages, rankings and preliminary standings.',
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
  placeholder.classList.toggle('active', !isHome);
  if (!isHome) {
    title.textContent = pageName;
    description.textContent = descriptions[pageName] || 'Manage this section of Ultimate Man of the World.';
    panelTitle.textContent = pageName + ' workspace';
    panelText.textContent = (descriptions[pageName] || 'This module is part of the new UMW foundation.') +
      ' Active workspace: Season ' + getActiveSeason() + '.';

    if (pageName === 'Start New Season') {
      panelText.textContent = 'Latest season: Season ' + getCurrentSeason() +
        '. Starting the next season creates a separate workspace. Previous season records remain untouched.';
      let action = document.getElementById('startSeasonAction');
      if (!action) {
        action = document.createElement('button');
        action.id = 'startSeasonAction';
        action.className = 'gold-button';
        action.textContent = 'START NEXT SEASON';
        action.addEventListener('click', () => {
          const next = getCurrentSeason() + 1;
          if (window.confirm('Create Season ' + next + '? Previous seasons will remain unchanged.')) {
            localStorage.setItem(CURRENT_SEASON_KEY, String(next));
            localStorage.setItem(ACTIVE_SEASON_KEY, String(next));
            renderSeason();
            showPage('Start New Season');
          }
        });
        document.querySelector('.workspace-panel').appendChild(action);
      }
      action.hidden = false;
    } else {
      const action = document.getElementById('startSeasonAction');
      if (action) action.hidden = true;
    }
  }
  navButtons.forEach(button => button.classList.toggle('active', button.dataset.page === pageName));
  sidebar.classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

navButtons.forEach(button => button.addEventListener('click', event => {
  event.preventDefault();
  showPage(button.dataset.page);
}));
document.querySelectorAll('[data-page]:not(.nav-item)').forEach(button => {
  button.addEventListener('click', event => {
    event.preventDefault();
    showPage(button.dataset.page);
  });
});
document.getElementById('menuToggle')?.addEventListener('click', () => sidebar.classList.toggle('open'));

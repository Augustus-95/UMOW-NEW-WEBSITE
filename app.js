const navButtons = [...document.querySelectorAll('[data-page]')];
const homePage = document.getElementById('page-Home');
const placeholder = document.getElementById('page-placeholder');
const sidebar = document.getElementById('sidebar');
const title = document.getElementById('sectionTitle');
const description = document.getElementById('sectionDescription');
const panelTitle = document.getElementById('panelTitle');
const panelText = document.getElementById('panelText');
const SEASON_KEY = 'umow_current_season';
function getCurrentSeason(){
  const saved = Number.parseInt(localStorage.getItem(SEASON_KEY) || '1', 10);
  return Number.isFinite(saved) && saved > 0 ? saved : 1;
}
function renderSeason(){
  const season = getCurrentSeason();
  const selector = document.getElementById('seasonSelector');
  if(selector){
    const previous = selector.value;
    selector.innerHTML = '';
    for(let i=1;i<=season;i++){
      const option = document.createElement('option');
      option.value = String(i);
      option.textContent = 'SEASON ' + i;
      selector.appendChild(option);
    }
    selector.value = String(Math.min(Number(previous)||season, season));
    if(!previous) selector.value = String(season);
  }
  document.querySelectorAll('[data-season-label]').forEach(node => {
    node.textContent = 'SEASON ' + season;
  });
  const seasonNumber = document.getElementById('seasonNumber');
  if(seasonNumber) seasonNumber.textContent = String(season).padStart(2, '0');
}
renderSeason();
document.getElementById('seasonSelector')?.addEventListener('change', event => {
  const selected = Number.parseInt(event.target.value, 10);
  if(Number.isFinite(selected) && selected > 0 && selected <= getCurrentSeason()){
    localStorage.setItem(SEASON_KEY, String(selected));
    renderSeason();
    const active = document.querySelector('.page.active');
    if(active && active.id === 'page-placeholder' && title.textContent === 'Start New Season'){
      showPage('Start New Season');
    }
  }
});
const descriptions = {
  'Registration':'Create and manage contestant profiles for the current season.',
  'Contestants':'Browse, edit and organize the official contestant roster.',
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
  'Finalists Gallery':'View the official finalists gallery.',
  'King\'s Gallery':'View the reigning titleholders and their portraits.',
  'Hall of Fame':'Explore the UMW Hall of Fame.',
  'Season\'s Archive':'Browse archived seasons and historical results.',
  'Start New Season':'Set up a new season using the season transition workflow.'
};
function showPage(pageName){
  const isHome = pageName === 'Home';
  homePage.classList.toggle('active', isHome);
  placeholder.classList.toggle('active', !isHome);
  if(!isHome){
    title.textContent = pageName;
    description.textContent = descriptions[pageName] || 'Manage this section of Ultimate Man of the World.';
    panelTitle.textContent = pageName + ' workspace';
    panelText.textContent = (descriptions[pageName] || 'This module is part of the UMW season workspace.') + ' The navigation is active; detailed tools will be added module by module.';
    if(pageName === 'Start New Season'){
      panelText.textContent = 'Current season: Season ' + getCurrentSeason() + '. Starting a new season will advance the season label throughout the website. Full season rollover and archive handling will be built as a separate workflow.';
      let action = document.getElementById('startSeasonAction');
      if(!action){
        action = document.createElement('button');
        action.id = 'startSeasonAction';
        action.className = 'gold-button';
        action.textContent = 'START NEXT SEASON';
        action.addEventListener('click', () => {
          const next = getCurrentSeason() + 1;
          if(window.confirm('Start Season ' + next + '? This updates the current season label.')){
            localStorage.setItem(SEASON_KEY, String(next));
            renderSeason();
            showPage('Start New Season');
          }
        });
        document.querySelector('.workspace-panel').appendChild(action);
      }
      action.hidden = false;
    } else {
      const action = document.getElementById('startSeasonAction');
      if(action) action.hidden = true;
    }
  }
  navButtons.forEach(button => button.classList.toggle('active', button.dataset.page === pageName));
  sidebar.classList.remove('open');
  window.scrollTo({top:0,behavior:'smooth'});
}
navButtons.forEach(button => button.addEventListener('click', event => {
  event.preventDefault();
  showPage(button.dataset.page);
}));
document.getElementById('menuToggle').addEventListener('click',()=>sidebar.classList.toggle('open'));

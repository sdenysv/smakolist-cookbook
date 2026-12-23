const loginView = document.querySelector('#login-view');
const dashboard = document.querySelector('#dashboard');
const loading = document.querySelector('#loading');
const loginForm = document.querySelector('#login-form');
const loginError = document.querySelector('#login-error');
const loginSubmit = document.querySelector('#login-submit');
const logout = document.querySelector('#logout');
const search = document.querySelector('#search');
const count = document.querySelector('#recipe-count');
const list = document.querySelector('#recipe-list');
const listMessage = document.querySelector('#list-message');
const dialog = document.querySelector('#delete-dialog');
const deleteForm = document.querySelector('#delete-form');
const deleteName = document.querySelector('#delete-name');
const deleteError = document.querySelector('#delete-error');
const deleteCancel = document.querySelector('#delete-cancel');
const deleteConfirm = document.querySelector('#delete-confirm');
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let recipes = [];
let selected = null;
let deleting = false;

function show(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function showLogin(message = '') {
  recipes = [];
  selected = null;
  list.replaceChildren();
  dashboard.hidden = true;
  logout.hidden = true;
  loading.hidden = true;
  loginView.hidden = false;
  loginForm.reset();
  show(loginError, message);
}

function errorMessage(response) {
  if (response.status === 429) return 'Забагато спроб входу. Спробуйте пізніше.';
  if (response.status === 503) return 'Панель адміністратора ще не налаштована.';
  if (response.status === 403) return 'Доступ заборонено. Відкрийте панель за налаштованою адресою.';
  return 'Не вдалося виконати запит. Спробуйте ще раз.';
}

async function loadRecipes() {
  show(listMessage, 'Завантаження рецептів…');
  try {
    const response = await fetch('/api/admin/recipes', { cache: 'no-store' });
    if (response.status === 401) return showLogin('Сеанс завершено. Увійдіть знову.');
    if (!response.ok) return show(listMessage, errorMessage(response));
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Invalid response');
    recipes = data.filter((recipe) => recipe && idPattern.test(recipe.id) && typeof recipe.name === 'string');
    render();
  } catch {
    show(listMessage, 'Не вдалося завантажити рецепти. Оновіть сторінку.');
  }
}

function render() {
  const query = search.value.trim().toLocaleLowerCase('uk');
  const visible = recipes.filter((recipe) => [recipe.name, recipe.category, recipe.description, ...(Array.isArray(recipe.ingredients) ? recipe.ingredients.map((item) => item?.name) : [])].join(' ').toLocaleLowerCase('uk').includes(query));
  count.textContent = `${visible.length} / ${recipes.length}`;
  list.replaceChildren();
  show(listMessage, visible.length ? '' : recipes.length ? 'Нічого не знайдено.' : 'Опублікованих рецептів ще немає.');
  for (const recipe of visible) {
    const row = document.createElement('li');
    row.className = 'admin-row';
    const photoUrl = typeof recipe.photoUrl === 'string' ? new URL(recipe.photoUrl, location.origin) : null;
    if (photoUrl && photoUrl.origin === location.origin && photoUrl.pathname === `/api/recipes/${recipe.id}/photo`) {
      const photo = document.createElement('img');
      photo.className = 'admin-photo';
      photo.alt = '';
      photo.loading = 'lazy';
      photo.src = photoUrl.href;
      photo.addEventListener('error', () => photo.replaceWith(placeholder()));
      row.append(photo);
    } else row.append(placeholder());
    const content = document.createElement('div');
    content.className = 'admin-row-content';
    const link = document.createElement('a');
    link.className = 'admin-row-title';
    link.href = `/?${new URLSearchParams({ recipe: recipe.id })}`;
    link.textContent = recipe.name;
    const meta = document.createElement('p');
    meta.className = 'admin-row-meta';
    const date = new Date(recipe.createdAt);
    meta.textContent = [recipe.category, Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('uk-UA')].filter(Boolean).join(' · ');
    content.append(link, meta);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-button admin-delete';
    remove.title = 'Видалити рецепт';
    remove.setAttribute('aria-label', `Видалити рецепт: ${recipe.name}`);
    const icon = document.createElement('img');
    icon.src = '/icons/trash-2.svg';
    icon.alt = '';
    remove.append(icon);
    remove.addEventListener('click', () => {
      selected = recipe;
      deleteName.textContent = recipe.name;
      show(deleteError, '');
      dialog.showModal();
    });
    row.append(content, remove);
    list.append(row);
  }
}

function placeholder() {
  const frame = document.createElement('span');
  frame.className = 'admin-photo admin-placeholder';
  const icon = document.createElement('img');
  icon.src = '/icons/utensils.svg';
  icon.alt = '';
  frame.append(icon);
  return frame;
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginSubmit.disabled = true;
  show(loginError, '');
  try {
    const response = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: loginForm.username.value, password: loginForm.password.value }) });
    loginForm.password.value = '';
    if (!response.ok) return show(loginError, response.status === 401 ? 'Неправильне ім’я користувача або пароль.' : errorMessage(response));
    loginView.hidden = true;
    dashboard.hidden = false;
    logout.hidden = false;
    await loadRecipes();
  } catch {
    loginForm.password.value = '';
    show(loginError, 'Не вдалося підключитися. Спробуйте ще раз.');
  } finally { loginSubmit.disabled = false; }
});

logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    const response = await fetch('/api/admin/logout', { method: 'POST' });
    if (!response.ok) return show(listMessage, errorMessage(response));
    showLogin();
  } catch { show(listMessage, 'Не вдалося вийти. Спробуйте ще раз.'); }
  finally { logout.disabled = false; }
});

search.addEventListener('input', render);
deleteCancel.addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', (event) => { if (deleting) event.preventDefault(); });
deleteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!selected || deleting) return;
  deleting = true;
  deleteConfirm.disabled = true;
  deleteCancel.disabled = true;
  show(deleteError, '');
  try {
    const response = await fetch(`/api/admin/recipes/${encodeURIComponent(selected.id)}`, { method: 'DELETE' });
    if (response.status === 401) { dialog.close(); return showLogin('Сеанс завершено. Увійдіть знову.'); }
    if (!response.ok) return show(deleteError, response.status === 404 ? 'Рецепт уже видалено. Оновіть сторінку.' : errorMessage(response));
    recipes = recipes.filter((recipe) => recipe.id !== selected.id);
    selected = null;
    dialog.close();
    render();
    search.focus();
  } catch { show(deleteError, 'Не вдалося видалити рецепт. Спробуйте ще раз.'); }
  finally { deleting = false; deleteConfirm.disabled = false; deleteCancel.disabled = false; }
});

try {
  const response = await fetch('/api/admin/session', { cache: 'no-store' });
  if (response.ok) {
    loading.hidden = true;
    dashboard.hidden = false;
    logout.hidden = false;
    await loadRecipes();
  } else showLogin(response.status === 401 ? '' : errorMessage(response));
} catch { showLogin('Не вдалося підключитися. Спробуйте ще раз.'); }
const labels = { breakfast: 'Сніданок', lunch: 'Обід', dinner: 'Вечеря', snack: 'Перекус' };
const examples = [
  { id: 'example-1', name: 'Тости з авокадо та яйцем', description: 'Простий і смачний початок дня.', tags: ['breakfast'], cookTimeMinutes: 15, photoUrl: 'https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=800&q=80', ingredients: [{ name: 'Хліб', quantity: 2, unit: 'скибки' }, { name: 'Авокадо', quantity: 1, unit: 'шт' }, { name: 'Яйце', quantity: 2, unit: 'шт' }], steps: ['Підсмажте хліб і розімніть авокадо.', 'Приготуйте яйця та викладіть на тости.'] },
  { id: 'example-2', name: 'Боул з лососем та овочами', description: 'Барвистий обід з рибою та свіжими овочами.', tags: ['lunch'], cookTimeMinutes: 25, photoUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80', ingredients: [{ name: 'Лосось', quantity: 150, unit: 'г' }, { name: 'Огірок', quantity: 1, unit: 'шт' }, { name: 'Помідори', quantity: 2, unit: 'шт' }, { name: 'Зелень', quantity: null, unit: '' }], steps: ['Приготуйте лосось до готовності.', 'Наріжте овочі та подавайте із зеленню.'] },
  { id: 'example-3', name: 'Паста з песто та томатами', description: 'Затишна вечеря з простих інгредієнтів.', tags: ['dinner'], cookTimeMinutes: 30, photoUrl: 'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?auto=format&fit=crop&w=800&q=80', ingredients: [{ name: 'Паста', quantity: 200, unit: 'г' }, { name: 'Помідори чері', quantity: 100, unit: 'г' }, { name: 'Песто', quantity: 2, unit: 'ст. л.' }], steps: ['Відваріть пасту до готовності.', 'Змішайте пасту з песто та помідорами.'] },
  { id: 'example-4', name: 'Йогурт з ягодами', description: 'Ніжний перекус із сезонними ягодами.', tags: ['snack', 'breakfast'], cookTimeMinutes: 5, photoUrl: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?auto=format&fit=crop&w=800&q=80', ingredients: [{ name: 'Натуральний йогурт', quantity: 200, unit: 'г' }, { name: 'Ягоди', quantity: 100, unit: 'г' }, { name: 'Мед', quantity: 1, unit: 'ч. л.' }], steps: ['Викладіть йогурт у миску.', 'Додайте ягоди та мед.'] },
  { id: 'example-5', name: 'Овочевий салат з нутом', description: 'Барвистий обід зі свіжими овочами.', tags: ['lunch', 'dinner'], cookTimeMinutes: 15, photoUrl: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=800&q=80', ingredients: [{ name: 'Готовий нут', quantity: 100, unit: 'г' }, { name: 'Овочі', quantity: 250, unit: 'г' }], steps: ['Помийте та наріжте овочі.', 'Змішайте овочі з нутом та улюбленою заправкою.'] },
  { id: 'example-6', name: 'Млинці до сніданку', description: 'Пухкі млинці для неспішного ранку.', tags: ['breakfast'], cookTimeMinutes: 25, photoUrl: 'https://images.unsplash.com/photo-1528207776546-365bb710ee93?auto=format&fit=crop&w=800&q=80', ingredients: [{ name: 'Борошно', quantity: 150, unit: 'г' }, { name: 'Молоко', quantity: 200, unit: 'мл' }, { name: 'Яйце', quantity: 1, unit: 'шт' }], steps: ['Змішайте інгредієнти до однорідності.', 'Обсмажте млинці з обох боків.'] }
];

const grid = document.querySelector('#recipe-grid');
const search = document.querySelector('#search');
const status = document.querySelector('#status');
const count = document.querySelector('#recipe-count');
const catalogue = document.querySelector('.catalogue');
const recipePage = document.querySelector('#recipe-page');
const recipeId = new URL(location.href).searchParams.get('recipe');
if (recipeId) {
  catalogue.hidden = true;
  recipePage.hidden = false;
  recipePage.innerHTML = '<p role="status">Завантажуємо рецепт...</p>';
}
let recipes = [];
let filter = 'all';
let showingExamples = false;

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const icon = (name) => `<img src="/icons/${name}.svg" alt="">`;
const placeholder = () => `<div class="photo-placeholder">${icon('utensils')}</div>`;
const image = (recipe) => recipe.photoUrl ? `<img src="${escapeHtml(recipe.photoUrl)}" alt="" loading="lazy">` : placeholder();
const quantity = (ingredient) => [ingredient.quantity == null ? '' : new Intl.NumberFormat('uk-UA').format(ingredient.quantity), ingredient.unit].filter(Boolean).join(' ');

function render() {
  const query = search.value.trim().toLocaleLowerCase('uk');
  const visible = recipes.filter((recipe) => {
    const matchesFilter = filter === 'all' || recipe.tags.includes(filter);
    const searchable = [recipe.name, recipe.description, recipe.category, ...recipe.ingredients.map((ingredient) => ingredient.name)].join(' ').toLocaleLowerCase('uk');
    return matchesFilter && searchable.includes(query);
  });
  count.textContent = `(${visible.length})`;
  grid.innerHTML = visible.length ? visible.map((recipe) => `
    <article class="recipe-card"><a class="card-link" href="/?recipe=${encodeURIComponent(recipe.id)}" aria-label="Відкрити рецепт: ${escapeHtml(recipe.name)}">
      <div class="card-header"><div class="card-owner"><img class="card-avatar" src="/assets/logo.png" alt=""><span>смаколист</span></div><div class="card-meals">${recipe.tags.filter((tag) => labels[tag]).map((tag) => `<span class="meal-badge">${escapeHtml(labels[tag])}</span>`).join('')}</div></div>
      <div class="card-image">${image(recipe)}${showingExamples ? '<span class="card-badge">ПРИКЛАД</span>' : ''}</div>
      <div class="card-content"><h3>${escapeHtml(recipe.name)}</h3>${recipe.description ? `<p class="card-description">${escapeHtml(recipe.description)}</p>` : ''}
      ${recipe.category || recipe.cookTimeMinutes ? `<div class="card-meta">${recipe.category ? `<span class="card-category">${escapeHtml(recipe.category)}</span>` : ''}${recipe.cookTimeMinutes ? `<span class="card-time">${icon('clock')} ${recipe.cookTimeMinutes} хв</span>` : ''}</div>` : ''}</div>
    </a></article>`).join('') : `<div class="empty">${icon('search')}<h3>Нічого не знайшлося</h3><p>Спробуйте інший запит або категорію.</p></div>`;
}

function showRecipe(recipe, isExample) {
  const tags = recipe.tags.map((tag) => labels[tag]).filter(Boolean);
  const hours = Math.floor(recipe.cookTimeMinutes / 60);
  const minutes = recipe.cookTimeMinutes % 60;
  const cookTime = [hours ? `${hours} год` : '', minutes ? `${minutes} хв` : ''].filter(Boolean).join(' ');
  const importUrl = `https://open.smakolist.pp.ua/import/${encodeURIComponent(recipe.id)}`;
  document.title = `${recipe.name} | Смаколист`;
  recipePage.innerHTML = `<a class="back-link" href="/">${icon('arrow-up-right')} До рецептів</a>
    <div class="detail-image">${image(recipe)}</div><div class="detail-body">
    <div class="detail-meta">${isExample ? '<span class="detail-example">Приклад рецепта</span>' : ''}${recipe.category ? `<span class="detail-category">${escapeHtml(recipe.category.toLocaleLowerCase('uk'))}</span>` : ''}${tags.map((tag) => `<span class="detail-tag">${escapeHtml(tag.toLocaleLowerCase('uk'))}</span>`).join('')}</div>
    ${recipe.cookTimeMinutes ? `<div class="detail-time">${icon('clock')} ${cookTime}</div>` : ''}
    <h1>${escapeHtml(recipe.name)}</h1>${recipe.description ? `<p>${escapeHtml(recipe.description)}</p>` : ''}
    ${!isExample ? `<div class="recipe-actions"><a class="add-to-app" href="${importUrl}">${icon('book-plus')} зберегти в застосунок</a></div>` : ''}
    ${recipe.ingredients.length ? `<section class="detail-section"><h2>Інгредієнти</h2><ul class="ingredients">${recipe.ingredients.map((ingredient) => `<li><span>${escapeHtml(ingredient.name)}</span><span>${escapeHtml(quantity(ingredient))}</span></li>`).join('')}</ul></section>` : ''}
    ${recipe.steps.length ? `<section class="detail-section"><h2>Кроки приготування</h2><ol class="steps">${recipe.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol></section>` : ''}</div>`;
}

search.addEventListener('input', render);
document.querySelector('.filters').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-filter]');
  if (!button) return;
  filter = button.dataset.filter;
  document.querySelectorAll('.filter').forEach((item) => { item.classList.toggle('active', item === button); item.setAttribute('aria-pressed', String(item === button)); });
  render();
});
document.addEventListener('keydown', (event) => { if (event.key === '/' && !recipeId && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); search.focus(); } });
document.addEventListener('error', (event) => { if (event.target.tagName === 'IMG' && (event.target.parentElement.classList.contains('card-image') || event.target.parentElement.classList.contains('detail-image'))) event.target.outerHTML = placeholder(); }, true);

try {
  const response = await fetch('/api/recipes');
  if (!response.ok) throw new Error('Unable to load recipes');
  recipes = await response.json();
  if (recipeId) {
    const example = examples.find((item) => item.id === recipeId);
    const recipe = recipes.find((item) => item.id === recipeId) || example;
    if (recipe) showRecipe(recipe, Boolean(example));
    else recipePage.innerHTML = '<a class="back-link" href="/">До рецептів</a><h1>Рецепт не знайдено</h1>';
  } else if (!recipes.length) {
    recipes = examples;
    showingExamples = true;
    status.textContent = 'Поки що тут немає опублікованих рецептів. Знайомтеся з прикладами.';
  }
  if (!recipeId) render();
} catch {
  if (recipeId) recipePage.innerHTML = '<a class="back-link" href="/">До рецептів</a><p role="alert">Не вдалося завантажити рецепт. Спробуйте оновити сторінку.</p>';
  else {
    status.classList.add('error');
    status.textContent = 'Не вдалося завантажити рецепти. Спробуйте оновити сторінку.';
  }
}
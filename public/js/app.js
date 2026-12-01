document.querySelectorAll('[data-table-search]').forEach((input) => {
  input.addEventListener('input', () => {
    const table = input.closest('.panel')?.querySelector('[data-filter-table]');
    if (!table) return;
    const query = input.value.trim().toLocaleLowerCase('fr');
    table.querySelectorAll('tbody tr').forEach((row) => {
      row.hidden = query !== '' && !row.textContent.toLocaleLowerCase('fr').includes(query);
    });
  });
});

document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (event) => {
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
});

document.querySelectorAll('.line-product[data-price-target]').forEach((select) => {
  select.addEventListener('change', () => {
    const option = select.selectedOptions[0];
    const input = document.getElementById(select.dataset.priceTarget);
    if (input && option?.dataset.price) input.value = option.dataset.price;
  });
});

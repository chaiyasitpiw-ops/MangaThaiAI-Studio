const example = document.getElementById('example');
example.onclick = () => {
    const query = document.getElementById('query');
    if (query.disabled) return;
    query.value = new URL('./example/series.html', location.href).href;
    document.getElementById('language').value = 'eng';
    document.getElementById('open').requestSubmit();
};

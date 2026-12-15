(function () {
  const endpoint = 'https://vawrdqreibhlfsfvxbpv.supabase.co/functions/v1/commercial-contacts';
  const anon = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZhd3JkcXJlaWJobGZzZnZ4YnB2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjcwNzg1MTAsImV4cCI6MjA4MjY1NDUxMH0.-mAobZK_dc3QOwey3Z8NbrtybWPoPRfBqW_IN0gehl8';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const digits = v => String(v ?? '').replace(/\D/g, '');
  let rows = [], type = 'promotor', initialized = false, badgeBusy = false;
  const sorting = { promotor: { key: '', direction: 1 }, vendedor: { key: '', direction: 1 } };
  const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
  const statusLabel = r => !r.active ? 'Inativo' : r.onboarding_status === 'completo' ? 'Ativo' : 'Pendente';
  const involvesLabel = r => r.uses_involves === false ? 'Não usa Involves' : r.involves_code || 'Sem registro';
  function columns() {
    return [ ['recipient_name','Nome completo (RH)'], ['recipient_code','Código'], ['cpf','CPF'], ['branch_code','Filial'],
      ...(type === 'promotor' ? [['manager_name','Gerente'],['coordinator_name','Coordenador']] : [['supervisor_name','Supervisor']]),
      ['involves_code','Código Involves'], ['commercial_phone','Telefone comercial'], ['status','Status'], ['action','Ação'] ];
  }
  function sortValue(r, key) {
    if (key === 'status') return statusLabel(r);
    if (key === 'involves_code') return involvesLabel(r);
    if (key === 'supervisor_name') return r.supervisor_name || r.supervisor_code || '';
    if (key === 'action') return 'Editar';
    return r[key] ?? '';
  }
  function displayValue(r, key) {
    if (key === 'status') return statusLabel(r);
    if (key === 'involves_code') return involvesLabel(r);
    if (key === 'supervisor_name') return r.supervisor_name || r.supervisor_code || '—';
    return r[key] || (key === 'cpf' || key === 'commercial_phone' ? 'Pendente' : '—');
  }
  async function request(body) {
    const { data: { session }, error } = await window.supabaseClient.auth.getSession();
    if (error || !session?.access_token) throw new Error('Entre novamente no sistema.');
    const response = await fetch(endpoint, { method: 'POST', headers: { apikey: anon, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Não foi possível concluir a operação.');
    return result.data;
  }
  const root = () => document.getElementById('commercial-contacts-view');
  const status = (message, error = false) => {
    const el = root()?.querySelector('[data-cc-status]');
    if (el) { el.textContent = message; el.className = `min-h-6 mb-4 text-sm ${error ? 'text-red-400' : 'text-slate-400'}`; }
  };
  async function badge() {
    if (String(window.userRole || '').toLowerCase() !== 'adm' || badgeBusy) return;
    badgeBusy = true;
    try {
      const count = Number((await request({ action: 'pending_count' }))?.pending_total || 0);
      for (const id of ['profile-commercial-contacts-icon-badge','profile-commercial-contacts-menu-badge','user-menu-commercial-contacts-icon-badge','user-menu-commercial-contacts-menu-badge']) {
        const el = document.getElementById(id);
        if (el) { el.textContent = count > 99 ? '99+' : String(count); el.classList.toggle('hidden', !count); }
      }
    } catch { /* A página continua disponível se o aviso não puder ser atualizado. */ }
    finally { badgeBusy = false; }
  }
  function render() {
    const table = root()?.querySelector('[data-cc-table]'); if (!table) return;
    const search = (root().querySelector('[data-cc-search]')?.value || '').toLocaleLowerCase('pt-BR');
    const filtered = rows.filter(r => r.recipient_type === type && [r.recipient_name,r.recipient_code,r.involves_code,r.cpf].join(' ').toLocaleLowerCase('pt-BR').includes(search));
    const order = sorting[type];
    if (order.key) filtered.sort((a,b) => {
      const x = String(sortValue(a,order.key)).trim(), y = String(sortValue(b,order.key)).trim();
      if (!x || !y) return x ? -1 : y ? 1 : 0;
      return collator.compare(x,y) * order.direction;
    });
    root().querySelectorAll('[data-cc-filter]').forEach(b => {
      const active = b.dataset.ccFilter === type; b.setAttribute('aria-selected', String(active));
      b.classList.toggle('bg-orange-600', active); b.classList.toggle('text-white', active);
    });
    const cols = columns();
    table.innerHTML = `<div class="cc-compact-sort"><label>Ordenar por <select data-compact-sort aria-label="Ordenar por coluna"><option value="">Selecione uma coluna</option>${cols.map(([key,label]) => `<option value="${key}" ${order.key === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label><button type="button" data-sort-direction ${order.key ? '' : 'disabled'}>${order.direction === 1 ? '↑ Crescente' : '↓ Decrescente'}</button></div>
      <table class="cc-responsive-table w-full text-left text-sm"><thead class="bg-slate-800 text-slate-300"><tr>
      ${cols.map(([key,label]) => { const active = order.key === key; return `<th scope="col" aria-sort="${active ? order.direction === 1 ? 'ascending' : 'descending' : 'none'}" class="px-4 py-3"><button type="button" data-sort-key="${key}" class="inline-flex items-center gap-2 whitespace-nowrap" title="Ordenar por ${esc(label)}">${esc(label)} <span aria-hidden="true">${active ? order.direction === 1 ? '↑' : '↓' : '↕'}</span></button></th>`; }).join('')}</tr></thead><tbody>
      ${filtered.map(r => `<tr class="border-t border-slate-700 text-slate-300">${cols.map(([key,label]) => `<td data-field="${key}" data-label="${esc(label)}" class="px-4 py-3 ${key === 'recipient_name' ? 'text-white' : key === 'status' ? r.onboarding_status === 'completo' ? 'text-emerald-400' : 'text-amber-400' : ''}">${key === 'action' ? `<button type="button" data-edit-code="${esc(r.recipient_code)}" class="rounded bg-orange-600 px-3 py-2 text-white">Editar</button>` : esc(displayValue(r,key))}</td>`).join('')}</tr>`).join('') || `<tr class="cc-empty"><td class="p-5" colspan="${cols.length}">Nenhum cadastro encontrado.</td></tr>`}</tbody></table>`;
  }
  async function load() {
    status('Carregando cadastros…');
    try {
      rows = await request({ action: 'list' }) || []; render();
      status(`${rows.filter(r => r.recipient_type === type).length} cadastro(s) nesta categoria.`);
      void badge();
      const pending = await request({ action: 'identity_pending' });
      const notice = root()?.querySelector('[data-identity-pending]');
      if (notice) {
        notice.hidden = !pending?.length;
        notice.innerHTML = (pending || []).map(op => `<p>Operação pendente para ${esc(op.type)} ${esc(op.code)}. <button data-retry="${esc(op.id)}">Retomar</button> · <button data-cancel="${esc(op.id)}">Cancelar</button></p>`).join('');
      }
    } catch (e) { status(e.message, true); }
  }
  function dialog(title) {
    const d = document.createElement('dialog');
    d.style.cssText = 'background:#142033;color:#e2e8f0;border:1px solid #40516a;border-radius:14px;padding:22px;width:min(560px,94vw);max-height:90vh;overflow:auto;z-index:10000';
    d.innerHTML = `<style>dialog::backdrop{background:#0009}.ci-field{display:block;width:100%;background:#0c1523;color:#fff;border:1px solid #40516a;border-radius:7px;padding:8px;margin:4px 0 12px}.ci-label{display:block;font-size:13px;color:#cbd5e1}.ci-btn{border:1px solid #52637a;border-radius:7px;padding:8px 13px;color:#fff;cursor:pointer}.ci-primary{background:#c2410c;border-color:#c2410c}.ci-danger{background:#991b1b;border-color:#991b1b}.ci-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.ci-msg{color:#fbbf24;font-size:13px;margin:8px 0;white-space:pre-line}</style>
      <h2 style="font-size:21px;font-weight:700;margin-bottom:12px">${esc(title)}</h2><div data-content></div>`;
    document.body.append(d); d.addEventListener('close', () => d.remove(), { once: true }); d.showModal();
    return d;
  }
  const field = (label, name, value = '', attrs = '') => `<label class="ci-label">${esc(label)}<input class="ci-field" name="${name}" value="${esc(value)}" ${attrs}></label>`;
  function edit(record = null, onSaved = null) {
    const selectedType = record?.recipient_type || type;
    const d = dialog(record ? 'Editar cadastro comercial' : `Cadastrar ${selectedType}`);
    const content = d.querySelector('[data-content]');
    content.innerHTML = `<form><div data-fields>
      ${field(selectedType === 'vendedor' ? 'Código RCA' : 'Código do promotor','code',record?.recipient_code || '',record ? 'readonly required' : 'required')}
      ${field('CPF','cpf',record?.cpf || '', 'inputmode="numeric" maxlength="14" required')}
      <label class="ci-label">Nome no RH<input class="ci-field" name="name" value="${esc(record?.recipient_name || '')}" readonly></label>
      ${field('Filial','branch',record?.branch_code || '')}
      ${selectedType === 'promotor' ? field('Código do gerente','manager_code',record?.manager_code || '', 'required') + field('Nome do gerente','manager_name',record?.manager_name || '', 'required') + field('Código do coordenador','coordinator_code',record?.coordinator_code || '', 'required') + field('Nome do coordenador','coordinator_name',record?.coordinator_name || '', 'required') : `<p class="ci-label">Supervisor ${esc(record?.supervisor_name || record?.supervisor_code || 'definido pelas vendas')}</p>`}
      ${field('Código Involves','involves',record?.involves_code || '')}
      <label class="ci-label" style="margin-bottom:12px"><input type="checkbox" name="no_involves" ${record?.uses_involves === false ? 'checked' : ''}> Não usa Involves</label>
      ${field('WhatsApp comercial','phone',record?.commercial_phone || '', 'type="tel"')}
      </div><div class="ci-msg" data-msg role="status"></div><div data-review></div>
      <div class="ci-actions"><button class="ci-btn ci-primary" type="submit">Conferir e salvar</button><button class="ci-btn" type="button" data-close>Cancelar</button>
      ${record ? '<button class="ci-btn ci-danger" type="button" data-delete>Excluir</button>' : ''}</div></form>`;
    const form = content.querySelector('form'), msg = form.querySelector('[data-msg]'), review = form.querySelector('[data-review]');
    const get = name => form.elements.namedItem(name)?.value?.trim() || '';
    let resolvedCpf = '', existing = record;
    async function lookup() {
      const cpf = digits(get('cpf')); if (cpf.length !== 11) { msg.textContent = 'Informe os 11 dígitos do CPF.'; return false; }
      try {
        const person = await request({ action: 'lookup_cpf', type: selectedType, code: get('code'), cpf });
        form.elements.name.value = person.name; resolvedCpf = cpf; msg.textContent = ''; return true;
      } catch (e) { form.elements.name.value = ''; resolvedCpf = ''; msg.textContent = e.message; return false; }
    }
    const noInvolves = form.elements.no_involves, involvesField = form.elements.involves;
    function updateInvolvesChoice() { involvesField.disabled = noInvolves.checked; if (noInvolves.checked) involvesField.value = ''; }
    noInvolves.addEventListener('change', updateInvolvesChoice); updateInvolvesChoice();
    form.elements.cpf.addEventListener('input', () => {
      resolvedCpf = ''; form.elements.name.value = ''; review.innerHTML = '';
      if (record && digits(get('cpf')) !== digits(record.cpf)) { form.elements.phone.value = ''; form.elements.involves.value = ''; noInvolves.checked = false; updateInvolvesChoice(); }
    });
    form.addEventListener('input', () => { review.innerHTML = ''; });
    form.elements.cpf.addEventListener('blur', () => { if (digits(get('cpf')).length === 11) void lookup(); });
    form.querySelector('[data-close]').onclick = () => d.close();
    form.querySelector('[data-delete]')?.addEventListener('click', () => { d.close(); remove(record); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const code = get('code');
        if (resolvedCpf !== digits(get('cpf')) && !await lookup()) return;
        const preview = await request({ action: 'identity_preview', type: selectedType, code, involves: get('involves') });
        existing = preview.record;
        if (!record && existing && selectedType === 'vendedor') { msg.textContent = 'Este RCA já está cadastrado. Abra o cadastro existente. O RCA não pode trocar de titular.'; return; }
        const remoteHolder = preview.remote_impact?.hierarchy_holder;
        const replacement = Boolean((!record && selectedType === 'promotor' && (existing || remoteHolder)) ||
          (existing && (digits(existing.cpf) ? digits(existing.cpf) !== digits(get('cpf')) :
            String(existing.recipient_name || '').toLocaleUpperCase('pt-BR') !== get('name').toLocaleUpperCase('pt-BR'))));
        if (replacement && selectedType === 'vendedor') { msg.textContent = 'O RCA já pertence a outro vendedor e não pode ser reutilizado.'; return; }
        const local = preview.local_owners || [], remote = preview.remote_impact?.involves_owners || [];
        const needsConfirm = replacement || local.length || remote.length;
        review.innerHTML = `<div class="ci-msg">${replacement ? `O código ${esc(code)} pertence a ${esc(existing?.recipient_name || remoteHolder)}. Confirme a substituição do promotor.\n` : ''}${local.length ? `Vínculo Involves no Evolution: ${local.map(x => esc(x.name || x.code)).join(', ')}.\n` : ''}${remote.length ? `Vínculo em Promotores, códigos: ${remote.map(esc).join(', ')}.` : ''}</div>
          ${needsConfirm ? '<label class="ci-label"><input type="checkbox" data-confirm> Confirmo a substituição dos vínculos indicados.</label>' : ''}
          ${replacement && (existing?.involves_code || preview.remote_impact?.current_involves) ? '<label class="ci-label"><input type="checkbox" data-carry> Vincular o Involves do titular anterior</label>' : ''}
          <button type="button" class="ci-btn ci-primary" data-final>Confirmar cadastro</button>`;
        msg.textContent = 'Confira os dados antes de confirmar.';
        const carryOption = review.querySelector('[data-carry]');
        if (carryOption) carryOption.onchange = () => {
          if (carryOption.checked) { noInvolves.checked = false; updateInvolvesChoice(); form.elements.involves.value = existing?.involves_code || preview.remote_impact.current_involves; form.requestSubmit(); }
        };
        review.querySelector('[data-final]').onclick = async () => {
          if (needsConfirm && !review.querySelector('[data-confirm]')?.checked) { msg.textContent = 'Confirme a substituição para continuar.'; return; }
          const final = review.querySelector('[data-final]'); final.disabled = true;
          try {
            const chosenInvolves = get('involves');
            await request({ action: 'identity_save', type: selectedType, code, cpf: get('cpf'), phone: get('phone'), branch: get('branch'), involves: chosenInvolves, no_involves: noInvolves.checked,
              manager_code: get('manager_code'), manager_name: get('manager_name'), coordinator_code: get('coordinator_code'), coordinator_name: get('coordinator_name'),
              expected_updated_at: existing?.updated_at, replace_code: replacement, transfer_from: local.map(x => x.code), remote_owners: remote });
            d.close(); await load(); if (onSaved) onSaved(code);
          } catch (e) { msg.textContent = e.message; final.disabled = false; }
        };
      } catch (e) { msg.textContent = e.message; }
    });
  }
  function remove(record) {
    const d = dialog('Excluir cadastro comercial'), content = d.querySelector('[data-content]');
    const candidates = rows.filter(r => r.recipient_type === record.recipient_type && r.recipient_code !== record.recipient_code && r.active);
    content.innerHTML = `<p>Cadastro de <strong>${esc(record.recipient_name)}</strong> (${esc(record.recipient_code)}).</p>
      <label class="ci-label"><input type="checkbox" data-migrate> Migrar os dados cadastrados para outra pessoa</label>
      <div data-destination hidden><label class="ci-label">Destino<select class="ci-field" data-target><option value="">Selecione</option>${candidates.map(r => `<option value="${esc(r.recipient_code)}">${esc(r.recipient_code)} · ${esc(r.recipient_name)}</option>`).join('')}</select></label>
      <button class="ci-btn" data-new>Cadastrar novo destino</button></div><div class="ci-msg" data-msg></div><div data-confirmation></div>
      <div class="ci-actions"><button class="ci-btn ci-danger" data-review>Conferir exclusão</button><button class="ci-btn" data-close>Cancelar</button></div>`;
    const msg = content.querySelector('[data-msg]'), dest = content.querySelector('[data-destination]'), select = content.querySelector('[data-target]');
    content.querySelector('[data-migrate]').onchange = e => { dest.hidden = !e.target.checked; content.querySelector('[data-confirmation]').innerHTML = ''; };
    content.querySelector('[data-close]').onclick = () => d.close();
    content.querySelector('[data-new]').onclick = () => { d.close(); edit(null, code => { remove(record); const next = [...document.querySelectorAll('dialog')].pop(); const box = next?.querySelector('[data-migrate]'); if (box) { box.checked = true; box.dispatchEvent(new Event('change')); next.querySelector('[data-target]').value = code; } }); };
    content.querySelector('[data-review]').onclick = async () => {
      try {
        const migrate = content.querySelector('[data-migrate]').checked, target = migrate ? select.value : '';
        if (migrate && !target) { msg.textContent = 'Selecione o destino da migração.'; return; }
        const p = await request({ action: 'identity_preview', type: record.recipient_type, code: record.recipient_code, target_code: target });
        const conflicts = Number(p.impact?.conflitos || 0) + Number(p.remote_impact?.conflitos || 0);
        const clients = Number(p.impact?.clientes || 0) + Number(p.remote_impact?.clientes || 0);
        const goals = Number(p.impact?.metas || 0) + Number(p.impact?.estrelas || 0) + Number(p.remote_impact?.metas || 0);
        msg.textContent = `${clients} vínculo(s) de clientes e ${goals} meta(s) nas duas bases. ${conflicts ? 'Há metas conflitantes no destino.' : ''}`;
        const conf = content.querySelector('[data-confirmation]');
        conf.innerHTML = `<p class="ci-msg">${migrate ? 'Os vínculos e metas serão transferidos ao destino e o cadastro atual será excluído.' : 'O cadastro, seus vínculos e metas serão apagados. Esta ação não pode ser desfeita.'} O histórico de vendas e visitas permanece preservado.</p>
          <label class="ci-label"><input type="checkbox" data-ack> Confirmo esta operação.</label><button class="ci-btn ci-danger" data-execute ${conflicts ? 'disabled' : ''}>${migrate ? 'Migrar e excluir' : 'Excluir definitivamente'}</button>`;
        conf.querySelector('[data-execute]').onclick = async () => {
          if (!conf.querySelector('[data-ack]').checked) { msg.textContent = 'Confirme a operação.'; return; }
          try { await request({ action: 'identity_delete', type: record.recipient_type, code: record.recipient_code, target_code: target, confirm_delete: !migrate, expected_updated_at: record.updated_at }); d.close(); await load(); }
          catch (e) { msg.textContent = e.message; }
        };
      } catch (e) { msg.textContent = e.message; }
    };
  }
  function init() {
    if (!initialized) {
      initialized = true; const view = root(); if (!view) return;
      const refresh = view.querySelector('[data-cc-refresh]');
      if (refresh) { const add = document.createElement('button'); add.type = 'button'; add.className = 'ci-add rounded bg-orange-600 px-3 py-2 text-white'; add.textContent = 'Novo cadastro'; add.onclick = () => edit(); refresh.parentElement.insertBefore(add, refresh); refresh.onclick = load; }
      const notice = document.createElement('div'); notice.dataset.identityPending = ''; notice.hidden = true; notice.className = 'mb-3 text-amber-400'; view.prepend(notice);
      notice.onclick = async e => { const b = e.target.closest('button'); if (!b) return; const id = b.dataset.retry || b.dataset.cancel; if (!id) return;
        if (b.dataset.cancel && !window.confirm('Cancelar a operação pendente? Se já tiver sido aplicada, ela será concluída.')) return;
        try { await request({ action: b.dataset.retry ? 'identity_retry' : 'identity_cancel', operation_id: id }); await load(); } catch (error) { status(error.message, true); } };
      view.querySelector('[data-cc-search]')?.addEventListener('input', render);
      view.querySelectorAll('[data-cc-filter]').forEach(b => b.onclick = () => { type = b.dataset.ccFilter; render(); status(`${rows.filter(r => r.recipient_type === type).length} cadastro(s) nesta categoria.`); });
      view.querySelector('[data-cc-table]')?.addEventListener('click', e => {
        if (e.target.closest('[data-sort-direction]')) { sorting[type].direction *= -1; render(); view.querySelector('[data-sort-direction]')?.focus(); return; }
        const sort = e.target.closest('[data-sort-key]');
        if (sort) { const order = sorting[type], key = sort.dataset.sortKey; order.direction = order.key === key ? -order.direction : 1; order.key = key; render(); view.querySelector(`[data-sort-key="${key}"]`)?.focus(); return; }
        const b = e.target.closest('[data-edit-code]');
        if (b) { const r = rows.find(x => x.recipient_type === type && x.recipient_code === b.dataset.editCode); if (r) edit(r); }
      });
      view.querySelector('[data-cc-table]')?.addEventListener('change', e => {
        if (!e.target.matches('[data-compact-sort]')) return;
        sorting[type] = { key: e.target.value, direction: 1 }; render(); view.querySelector('[data-compact-sort]')?.focus();
      });
    }
    void load();
  }
  window.initCommercialContacts = init;
  window.refreshCommercialContactsBadge = badge;
  window.addEventListener('commercial-contacts-role-ready', () => void badge());
})();

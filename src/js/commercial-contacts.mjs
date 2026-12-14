(function () {
    const endpoint = 'https://vawrdqreibhlfsfvxbpv.supabase.co/functions/v1/commercial-contacts';
    const evolutionAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZhd3JkcXJlaWJobGZzZnZ4YnB2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjcwNzg1MTAsImV4cCI6MjA4MjY1NDUxMH0.-mAobZK_dc3QOwey3Z8NbrtybWPoPRfBqW_IN0gehl8';
    let records = [];
    let currentType = 'promotor';
    let initialized = false;
    let pendingSellerCount = 0;

    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));

    async function request(payload) {
        const client = window.supabaseClient;
        const { data: { session }, error } = await client.auth.getSession();
        if (error || !session?.access_token) throw new Error('Sua sessão expirou. Entre novamente no sistema.');
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
                apikey: evolutionAnonKey,
                Authorization: `Bearer ${session.access_token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Não foi possível acessar os cadastros comerciais.');
        return result.data;
    }

    function setStatus(message, error = false) {
        const el = document.querySelector('#commercial-contacts-view [data-cc-status]');
        if (!el) return;
        el.textContent = message || '';
        el.className = `min-h-6 mb-4 text-sm ${error ? 'text-red-400' : 'text-slate-400'}`;
    }

    function setBadge(id, count) {
        const badge = document.getElementById(id);
        if (!badge) return;
        const visible = String(window.userRole || '').trim().toLowerCase() === 'adm' && count > 0;
        badge.classList.toggle('hidden', !visible);
        badge.textContent = visible ? String(count > 99 ? '99+' : count) : '';
        badge.setAttribute('aria-label', visible ? `${count} vendedores aguardando cadastro comercial` : '');
        badge.title = visible ? `${count} vendedor(es) aguardando telefone comercial` : '';
    }

    async function refreshAdminBadge() {
        const badgeIds = [
            'profile-commercial-contacts-icon-badge', 'profile-commercial-contacts-menu-badge',
            'user-menu-commercial-contacts-icon-badge', 'user-menu-commercial-contacts-menu-badge'
        ];
        if (String(window.userRole || '').trim().toLowerCase() !== 'adm') {
            pendingSellerCount = 0;
            badgeIds.forEach(id => setBadge(id, 0));
            return 0;
        }
        try {
            const result = await request({ action: 'pending_count' });
            pendingSellerCount = Number(result?.pending_sellers || 0);
            badgeIds.forEach(id => setBadge(id, pendingSellerCount));
        } catch {
            pendingSellerCount = 0;
            badgeIds.forEach(id => setBadge(id, 0));
        }
        return pendingSellerCount;
    }

    function render() {
        const root = document.querySelector('#commercial-contacts-view [data-cc-table]');
        if (!root) return;
        const query = (document.querySelector('#commercial-contacts-view [data-cc-search]')?.value || '').trim().toLocaleLowerCase('pt-BR');
        const filtered = records.filter((row) => row.recipient_type === currentType &&
            `${row.recipient_name} ${row.source_name || ''} ${row.recipient_code} ${row.branch_code || ''}`.toLocaleLowerCase('pt-BR').includes(query));
        document.querySelectorAll('#commercial-contacts-view [data-cc-filter]').forEach((button) => {
            const selected = button.dataset.ccFilter === currentType;
            button.setAttribute('aria-selected', String(selected));
            button.classList.toggle('bg-[#FF5E00]', selected && document.body.dataset.app !== 'evolution');
            button.classList.toggle('bg-orange-600', selected && document.body.dataset.app === 'evolution');
            button.classList.toggle('text-white', selected);
            button.classList.toggle('text-slate-300', !selected);
        });

        if (!filtered.length) {
            const message = currentType === 'vendedor'
                ? 'Nenhum vendedor ativo do mês foi carregado para esta lista.'
                : 'Nenhum promotor encontrado.';
            root.innerHTML = `<p class="px-5 py-8 text-center text-sm text-slate-400">${message}</p>`;
            return;
        }

        const isEvolution = document.body.dataset.app === 'evolution';
        const border = isEvolution ? 'border-white/10' : 'border-slate-800';
        const header = isEvolution ? 'bg-white/5 text-slate-300' : 'bg-slate-900 text-slate-300';
        const hierarchyHeaders = currentType === 'promotor'
            ? '<th scope="col" class="px-4 py-3 font-semibold">Gerente</th><th scope="col" class="px-4 py-3 font-semibold">Coordenador</th>'
            : '<th scope="col" class="px-4 py-3 font-semibold">Supervisor</th>';
        root.innerHTML = `<table class="w-full min-w-[1200px] text-left text-sm"><thead class="${header}"><tr>
            <th scope="col" class="px-4 py-3 font-semibold">Nome completo (RH)</th><th scope="col" class="px-4 py-3 font-semibold">Código</th><th scope="col" class="px-4 py-3 font-semibold">CPF</th><th scope="col" class="px-4 py-3 font-semibold">Filial</th>${hierarchyHeaders}
            <th scope="col" class="px-4 py-3 font-semibold">Telefone comercial</th><th scope="col" class="px-4 py-3 font-semibold">Status</th><th scope="col" class="px-4 py-3 font-semibold">Ação</th>
        </tr></thead><tbody>${filtered.map((row) => {
            const encoded = encodeURIComponent(row.recipient_code);
            const status = !row.active ? '<span class="text-slate-500">Inativo</span>'
                : !row.identity_verified ? '<span class="text-amber-400">Nome pendente</span>'
                : row.recipient_type === 'vendedor' && !row.supervisor_code ? '<span class="text-amber-400">Supervisor pendente</span>'
                : !row.commercial_phone ? '<span class="text-amber-400">WhatsApp pendente</span>'
                : '<span class="text-emerald-400">Ativo</span>';
            const nameCell = row.recipient_type === 'promotor' && !isEvolution
                ? `<input data-cc-name type="text" autocomplete="name" aria-label="Nome completo no RH para ${escapeHtml(row.recipient_code)}" value="${escapeHtml(row.recipient_name)}" placeholder="Nome completo do RH" class="w-64 rounded-md border ${border} bg-black/20 px-3 py-2 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500">`
                : `<span class="text-white">${escapeHtml(row.recipient_name)}</span>`;
            const hierarchyCells = row.recipient_type === 'promotor'
                ? `<td class="px-4 py-3 text-slate-400">${escapeHtml(row.manager_name || '—')}</td><td class="px-4 py-3 text-slate-400">${escapeHtml(row.coordinator_name || '—')}</td>`
                : `<td class="px-4 py-3 text-slate-400">${escapeHtml(row.supervisor_name || row.supervisor_code || '—')}</td>`;
            return `<tr class="border-t ${border}" data-cc-row data-type="${escapeHtml(row.recipient_type)}" data-code="${escapeHtml(encoded)}">
                <td class="px-4 py-3">${nameCell}</td><td class="px-4 py-3 text-slate-400">${escapeHtml(row.recipient_code)}</td>
                <td class="px-4 py-3 text-slate-400">${escapeHtml(row.cpf || '—')}</td><td class="px-4 py-3 text-slate-400">${escapeHtml(row.branch_code || '—')}</td>
                ${hierarchyCells}
                <td class="px-4 py-3"><input data-cc-phone type="tel" inputmode="tel" autocomplete="tel" aria-label="Telefone comercial de ${escapeHtml(row.recipient_name)}" placeholder="+5573999999999" value="${escapeHtml(row.commercial_phone || '')}" class="w-52 rounded-md border ${border} bg-black/20 px-3 py-2 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500"></td>
                <td class="px-4 py-3">${status}</td>
                <td class="px-4 py-3 whitespace-nowrap"><button type="button" data-cc-save class="rounded-md bg-orange-600 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-500">Salvar</button>
                <button type="button" data-cc-toggle class="ml-2 text-xs text-slate-400 hover:text-white">${row.active ? 'Desativar' : 'Ativar'}</button></td>
            </tr>`;
        }).join('')}</tbody></table>`;
    }

    async function load() {
        setStatus('Carregando cadastros…');
        try {
            records = await request({ action: 'list' }) || [];
            render();
            const suffix = pendingSellerCount > 0 ? ` • ${pendingSellerCount} vendedor(es) aguardando telefone comercial.` : '';
            setStatus(`${records.filter((row) => row.recipient_type === currentType).length} cadastro(s) nesta categoria.${suffix}`);
            void refreshAdminBadge();
        } catch (error) {
            setStatus(error.message, true);
            const root = document.querySelector('#commercial-contacts-view [data-cc-table]');
            if (root) root.innerHTML = '';
        }
    }

    function init() {
        if (!initialized) {
            initialized = true;
            void refreshAdminBadge();
            document.querySelector('#commercial-contacts-view [data-cc-refresh]')?.addEventListener('click', load);
            document.querySelector('#commercial-contacts-view [data-cc-search]')?.addEventListener('input', render);
            document.querySelectorAll('#commercial-contacts-view [data-cc-filter]').forEach((button) => {
                button.addEventListener('click', () => { currentType = button.dataset.ccFilter; render(); loadCount(); });
            });
            document.querySelector('#commercial-contacts-view [data-cc-table]')?.addEventListener('click', async (event) => {
                const button = event.target.closest('[data-cc-save], [data-cc-toggle]');
                if (!button) return;
                const rowEl = button.closest('[data-cc-row]');
                const code = decodeURIComponent(rowEl?.dataset.code || '');
                const type = rowEl?.dataset.type;
                const record = records.find((item) => item.recipient_type === type && item.recipient_code === code);
                if (!record) return;
                button.disabled = true;
                try {
                    if (button.hasAttribute('data-cc-save')) {
                        const phone = rowEl.querySelector('[data-cc-phone]')?.value || '';
                        const recipientName = rowEl.querySelector('[data-cc-name]')?.value?.trim() || record.recipient_name;
                        await request({ action: 'save', record: { ...record, recipient_name: recipientName, commercial_phone: phone } });
                        setStatus(`Cadastro de ${recipientName} salvo.`);
                    } else {
                        await request({ action: 'set_active', recipient_type: type, recipient_code: code, active: !record.active });
                        setStatus(`${record.recipient_name} atualizado.`);
                    }
                    await load();
                } catch (error) {
                    setStatus(error.message, true);
                } finally {
                    button.disabled = false;
                }
            });
        }
        void load();
    }

    function loadCount() {
        setStatus(`${records.filter((row) => row.recipient_type === currentType).length} cadastro(s) nesta categoria.`);
    }

    window.initCommercialContacts = init;
    window.refreshCommercialContactsBadge = refreshAdminBadge;
    window.addEventListener('commercial-contacts-role-ready', () => void refreshAdminBadge());
})();

import { createCityPopulationTable } from './city-population.mjs?v=20261221';
import { changedDimensionRows, clientSummaryNeedsRefresh } from './dimension-sync.mjs?v=20261103-1';
import { createPlanningPanel } from './planning.mjs?v=20261110-financial-pdf';
import { createCommercialHealthPanel } from './commercial-health.mjs?v=20261223-health-categories';
import { createExpensePanel } from './expenses.mjs?v=20261218-sync-status';
import { installNavigationRail } from './navigation-rail.mjs?v=20261211';
import { startRefreshProgress } from './refresh-progress.mjs?v=20261023-compact';
import * as DashboardGoals from './dashboard-goals.mjs?v=20261111-audit';
import { isVendorRankingEligible } from "./vendor-ranking.mjs?v=20261001-all-rankings";
import supabase from './supabase.js?v=5';

import {
    calcVariation,
    renderTableEmptyState,
    updateEl,
    generateYearOptionsHtml,
    generateMonthOptionsHtml,  formatNumber, formatPercentage, escapeHtml, formatCurrency, formatTons, formatInteger, formatDecimal1, formatCompact, MONTHS_PT, MONTHS_PT_SHORT, MONTHS_PT_INITIALS, setElementLoading, restoreElementState , handleDropdownsClickaway, closeAllDropdowns, TABLE_ICONS, updateSvgPaths, uncheckAllCheckboxes, debounce, clearArrays , showToast} from './utils.js';

// Improve Chart.js resolution
if (typeof window !== 'undefined' && typeof window.Chart !== 'undefined') {
    window.Chart.defaults.devicePixelRatio = Math.max(window.devicePixelRatio || 1, 2);
}



let estrelasDetailedData = [];
let estrelasQtdMarcas = 0;


    // --- Loading Helpers ---
    // Only a genuine panel navigation may open the full-screen Prime curtain.
    // Filter refreshes still fetch and render their data without covering the view.
    let navigationLoadingTarget = null;
    let lastNavigationView = null;
    const panelLoadingTargets = {
        dashboard: 'main-dashboard-view', city: 'city-view', boxes: 'boxes-view',
        branch: 'branch-view', comparison: 'comparison-view',
        innovations: 'innovations-month-view', estrelas: 'estrelas-view',
        agenda: 'agenda-view', 'loja-perfeita': 'loja-perfeita-view', jbp: 'jbp-view'
    };

    window.showDashboardLoading = function(targetId = 'main-dashboard-view', loadingText = '') {
        if (navigationLoadingTarget !== targetId) return;
        const container = document.getElementById(targetId);
        if (!container || container.classList.contains('hidden')) return;
        let overlay = document.getElementById('dashboard-loading-overlay');

        // If overlay exists but is in a different container, move it
        if (overlay && overlay.parentElement !== container) {
            overlay.remove();
            overlay = null; 
        }

        if (!overlay && container) {
            overlay = document.createElement('div');
            overlay.id = 'dashboard-loading-overlay';
            overlay.className = 'dashboard-loading-overlay';
            overlay.innerHTML = `<div class="dashboard-loading-spinner"></div>${loadingText ? `<div class="mt-2 text-sm text-slate-400 font-semibold">${loadingText}</div>` : ''}`;
            // Make sure container is relative for absolute positioning
            if (getComputedStyle(container).position === 'static') {
                container.style.position = 'relative';
            }
            container.appendChild(overlay);
        }

        if (overlay && loadingText) {
            const textDiv = overlay.querySelector('.mt-2');
            if (textDiv) {
                textDiv.textContent = loadingText;
            } else {
                overlay.innerHTML += `<div class="mt-2 text-sm text-slate-400 font-semibold">${loadingText}</div>`;
            }
        }
 else if (overlay) {
            overlay.classList.remove('hidden');
        }
    }

    window.hideDashboardLoading = function(targetId = 'main-dashboard-view') {
        const overlay = document.getElementById('dashboard-loading-overlay');
        if (overlay?.parentElement?.id === targetId) overlay.classList.add('hidden');
    }

// Modal functions

/**
 * Creates a table row for the detailed modal safely using DOM API
 * to prevent XSS and improve performance.
 * @param {Object} row - The data row object
 * @param {number} index - The index for alternating row colors
 * @param {number|string} realizado - The realized amount
 * @param {string} realizedUnit - The unit string for realized amount
 * @param {number|string} meta - The target amount
 * @param {string} metaUnit - The unit string for target amount
 * @param {number|string} share - The share percentage
 * @param {string} shareColorClass - The color class for the share text
 * @returns {string} The constructed HTML string for the table row
 */
function createDetalhadoRow(row, index, realizado, realizedUnit, meta, metaUnit, share, shareColorClass) {
    const bgClass = index % 2 === 0 ? 'bg-transparent' : 'bg-white/[0.02]';
    const realizedUnitHtml = realizedUnit ? `<span class="text-xs text-slate-400">${escapeHtml(realizedUnit)}</span>` : '';
    const metaUnitHtml = metaUnit ? `<span class="text-xs">${escapeHtml(metaUnit)}</span>` : '';

    // ⚡ Bolt Optimization: Return a formatted HTML string instead of using document.createElement for every cell
    return `
        <tr class="border-b border-white/5 hover:bg-white/5 transition-colors ${bgClass}">
            <td class="py-3 px-4 whitespace-nowrap text-slate-200">${escapeHtml(row.vendedor_nome || 'N/D')}</td>
            <td class="py-3 px-4 whitespace-nowrap">
                <span class="px-2 py-1 rounded bg-slate-800 text-slate-300 text-xs border border-slate-700">${escapeHtml(row.filial || 'N/D')}</span>
            </td>
            <td class="py-3 px-4 text-right font-medium text-white">${escapeHtml(realizado)}${realizedUnit ? ' ' : ''}${realizedUnitHtml}</td>
            <td class="py-3 px-4 text-right text-slate-400">${escapeHtml(meta)}${metaUnit ? ' ' : ''}${metaUnitHtml}</td>
            <td class="py-3 px-4 text-right font-bold ${escapeHtml(shareColorClass)}">${escapeHtml(share)}%</td>
        </tr>
    `;
}

window.openDetalhadoModal = function(type) {
    const modal = document.getElementById('modal-resultado-detalhado');
    const title = document.getElementById('modal-detalhado-title');
    const subtitle = document.getElementById('modal-detalhado-subtitle');
    const thead = document.getElementById('modal-detalhado-thead');
    const tbody = document.getElementById('modal-detalhado-tbody');
    
    // Reset contents
    thead.textContent = '';
    tbody.textContent = '';
    subtitle.classList.add('hidden');
    
    let totalRealizado = 0;

    if (!estrelasDetailedData || estrelasDetailedData.length === 0) {
        title.textContent = type === 'sellout' ? 'Resultado Detalhado - Sellout' : (type === 'positivacao' ? 'Resultado Detalhado - Positivação' : 'Resultado Detalhado - Aceleradores');
        thead.textContent = '';
        tbody.innerHTML = `
            <tr>
                <td class="py-12 px-4 text-center text-slate-400" colspan="100%">
                    <div class="flex flex-col items-center justify-center">
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-12 w-12 mb-3 text-slate-500 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
                        </svg>
                        <span class="text-base font-medium text-slate-300">Nenhum dado encontrado</span>
                        <span class="text-sm mt-1">Ajuste os filtros ou aguarde a sincronização.</span>
                    </div>
                </td>
            </tr>`;
        modal.classList.remove('hidden');
        return;
    }

    if (type === 'sellout') {
        title.innerHTML = `<span class="flex items-center text-indigo-400">${TABLE_ICONS.chart} Resultado Detalhado - Sellout</span>`;
        thead.innerHTML = `
            <th class="py-3 px-4 text-left rounded-tl-lg bg-indigo-500/10 text-indigo-200">${TABLE_ICONS.vendedor}Vendedor</th>
            <th class="py-3 px-4 text-left bg-indigo-500/10 text-indigo-200">${TABLE_ICONS.filial}Filial</th>
            <th class="py-3 px-4 text-right bg-indigo-500/10 text-indigo-200">${TABLE_ICONS.target}Meta Salty</th>
            <th class="py-3 px-4 text-right bg-indigo-500/10 text-indigo-200">${TABLE_ICONS.chart}Realizado Salty</th>
            <th class="py-3 px-4 text-right bg-indigo-500/10 text-indigo-200">${TABLE_ICONS.target}Meta Foods</th>
            <th class="py-3 px-4 text-right rounded-tr-lg bg-indigo-500/10 text-indigo-200">${TABLE_ICONS.chart}Realizado Foods</th>
        `;
        
        const sortedDataSellout = estrelasDetailedData.filter(isVendorRankingEligible).sort((a, b) => {
            const valA = (a.sellout_salty || 0) + (a.sellout_foods || 0);
            const valB = (b.sellout_salty || 0) + (b.sellout_foods || 0);
            return valB - valA;
        });

        // ⚡ Bolt Optimization: Replace document.createElement with innerHTML array join
        const htmlArray = sortedDataSellout.map((row, index) => {
            const metaSalty = (row.meta_salty || 0).toFixed(2);
            const realizadoSalty = ((row.sellout_salty || 0) / 1000.0).toFixed(2);
            const metaFoods = (row.meta_foods || 0).toFixed(2);
            const realizadoFoods = ((row.sellout_foods || 0) / 1000.0).toFixed(2);
            
            const bgClass = index % 2 === 0 ? 'bg-transparent' : 'bg-white/[0.02]';
            return `
                <tr class="hover:bg-white/5 transition-colors border-b border-white/5 ${bgClass}">
                    <td class="py-3 px-4 text-slate-300 font-medium">
                        <div class="flex items-center">
                            <span class="w-6 h-6 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center text-xs mr-3 shrink-0">${index + 1}</span>
                            <span class="truncate max-w-[200px]" title="${escapeHtml(row.vendedor_nome)}">${escapeHtml(row.vendedor_nome)}</span>
                        </div>
                    </td>
                    <td class="py-3 px-4 text-slate-400 font-mono text-sm">${escapeHtml(row.filial)}</td>
                    <td class="py-3 px-4 text-right font-medium text-slate-400">${escapeHtml(metaSalty)} tons</td>
                    <td class="py-3 px-4 text-right font-bold text-white">${escapeHtml(realizadoSalty)} tons</td>
                    <td class="py-3 px-4 text-right font-medium text-slate-400">${escapeHtml(metaFoods)} tons</td>
                    <td class="py-3 px-4 text-right font-bold text-white">${escapeHtml(realizadoFoods)} tons</td>
                </tr>
            `;
        });
        tbody.innerHTML = htmlArray.join('');
        
    } else if (type === 'positivacao') {
        title.innerHTML = `<span class="flex items-center text-emerald-400">${TABLE_ICONS.chart} Resultado Detalhado - Positivação</span>`;
        thead.innerHTML = `
            <th class="py-3 px-4 text-left rounded-tl-lg bg-emerald-500/10 text-emerald-200">${TABLE_ICONS.vendedor}Vendedor</th>
            <th class="py-3 px-4 text-left bg-emerald-500/10 text-emerald-200">${TABLE_ICONS.filial}Filial</th>
            <th class="py-3 px-4 text-right bg-emerald-500/10 text-emerald-200">${TABLE_ICONS.chart}Realizado</th>
            <th class="py-3 px-4 text-right bg-emerald-500/10 text-emerald-200">${TABLE_ICONS.target}Meta</th>
            <th class="py-3 px-4 text-right rounded-tr-lg bg-emerald-500/10 text-emerald-200">${TABLE_ICONS.share}% Share</th>
        `;
        
        totalRealizado = estrelasDetailedData.reduce((acc, curr) => acc + ((curr.pos_salty || 0) + (curr.pos_foods || 0)), 0);
        
        const sortedDataPos = estrelasDetailedData.filter(isVendorRankingEligible).sort((a, b) => {
            const valA = (a.pos_salty || 0) + (a.pos_foods || 0);
            const valB = (b.pos_salty || 0) + (b.pos_foods || 0);
            return valB - valA;
        });

        // ⚡ Bolt Optimization: Replace document.createElement with innerHTML array join
        const htmlArray = sortedDataPos.map((row, index) => {
            const realizado = (row.pos_salty || 0) + (row.pos_foods || 0);
            const meta = row.meta_pos || 0;
            const share = totalRealizado > 0 ? ((realizado / totalRealizado) * 100).toFixed(2) : 0;
            return createDetalhadoRow(row, index, realizado, 'PDV(s)', meta, 'PDV(s)', share, 'text-emerald-400');
        });
        tbody.innerHTML = htmlArray.join('');
        
    } else if (type === 'aceleradores') {
        title.innerHTML = `<span class="flex items-center text-amber-400">${TABLE_ICONS.target} Resultado Detalhado - Aceleradores</span>`;
        subtitle.textContent = `Total de Marcas Cadastradas: ${estrelasQtdMarcas}`;
        subtitle.classList.remove('hidden');
        
        thead.innerHTML = `
            <th class="py-3 px-4 text-left rounded-tl-lg bg-amber-500/10 text-amber-200">${TABLE_ICONS.vendedor}Vendedor</th>
            <th class="py-3 px-4 text-left bg-amber-500/10 text-amber-200">${TABLE_ICONS.filial}Filial</th>
            <th class="py-3 px-4 text-right bg-amber-500/10 text-amber-200">${TABLE_ICONS.chart}Aceleradores (Realizado)</th>
            <th class="py-3 px-4 text-right bg-amber-500/10 text-amber-200">${TABLE_ICONS.target}Meta (50% da Pos.)</th>
            <th class="py-3 px-4 text-right rounded-tr-lg bg-amber-500/10 text-amber-200">${TABLE_ICONS.share}% Share</th>
        `;
        
        totalRealizado = estrelasDetailedData.reduce((acc, curr) => acc + (curr.acel_realizado || 0), 0);
        
        const sortedDataAcel = estrelasDetailedData.filter(isVendorRankingEligible).sort((a, b) => {
            const valA = a.acel_realizado || 0;
            const valB = b.acel_realizado || 0;
            return valB - valA;
        });

        // ⚡ Bolt Optimization: Replace document.createElement with innerHTML array join
        const htmlArray = sortedDataAcel.map((row, index) => {
            const realizado = row.acel_realizado || 0;
            const metaPositivação = row.meta_pos || 0;
            const meta = Math.ceil(metaPositivação * 0.5); 
            const share = totalRealizado > 0 ? ((realizado / totalRealizado) * 100).toFixed(2) : 0;
            return createDetalhadoRow(row, index, realizado, null, meta, null, share, 'text-amber-400');
        });
        tbody.innerHTML = htmlArray.join('');
    }

    modal.classList.remove('hidden');
};

window.closeDetalhadoModal = function() {
    const modal = document.getElementById('modal-resultado-detalhado');
    modal.classList.add('hidden');
};




function getDefaultFilterDates(lastSalesDate) {
    let currentYear = '';
    let currentMonth = '';
    if (typeof lastSalesDate !== 'undefined' && lastSalesDate) {
        const lastDate = new Date(lastSalesDate + 'T12:00:00');
        currentYear = String(lastDate.getFullYear());
        currentMonth = String(lastDate.getMonth() + 1).padStart(2, '0');
    } else {
        const now = new Date();
        currentYear = String(now.getFullYear());
        currentMonth = String(now.getMonth() + 1).padStart(2, '0');
    }
    return { currentYear, currentMonth };
}

// --- Logging System ---
const AppLog = {
    log: (...args) => console.log(...args),
    warn: (...args) => console.warn(...args),
    error: (...args) => console.error(...args)
};

// --- Toast Notification System ---
window.showToast = showToast;

document.addEventListener('DOMContentLoaded', () => {
    setupGoalsFilters();
    AppLog.log("App Version: 2.0 (Cache Refresh Split)");
    let isMainDashboardInitialized = false;
    let isInnovationsInitialized = false;
    let isLojaPerfeitaInitialized = false;
    let isEstrelasInitialized = false;
    if(window.initPresentationLogic) window.initPresentationLogic();
let lpSelectedFiliais = [];
let lpSelectedSupervisors = [];
let lpSelectedVendedores = [];
let lpSelectedRedes = [];
let lpSelectedPesquisadores = [];

let lpSelectedCidades = [];

let estrelasSelectedFiliais = [];
let estrelasSelectedCidades = [];
let estrelasSelectedSupervisors = [];
let estrelasSelectedVendedores = [];
let estrelasSelectedFornecedores = [];
let estrelasSelectedTiposVenda = [];
let estrelasSelectedRedes = [];
let estrelasSelectedCategorias = [];

    // --- GLOBAL NAVIGATION HISTORY ---
    let currentActiveView = 'dashboard';
    let viewHistory = [];

    function setupGlobalEsc() {
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                // Priority 1: Check Open Modals
                const openModal = document.querySelector('.fixed.inset-0:not(.hidden)');
                if (openModal) {
                    // Try to click the close button if it exists
                    const closeBtn = openModal.querySelector('button[id$="close-btn"], button[id^="close-"]');
                    if (closeBtn) {
                        closeBtn.click();
                    } else {
                        openModal.classList.add('hidden');
                    }
                    return;
                }

                // Priority 2: View Navigation
                if (viewHistory.length > 0) {
                    const prevView = viewHistory.pop();
                    renderView(prevView, { skipHistory: true });
                }
            }
        });
    }
    setupGlobalEsc();

    // --- Auth & Navigation Elements ---
    const loginView = document.getElementById('login-view');
    const appLayout = document.getElementById('app-layout');
    const googleLoginBtn = document.getElementById('google-login-btn');
    const loginError = document.getElementById('login-error');
    const logoutBtn = document.getElementById('logout-btn');
    const logoutBtnPendente = document.getElementById('logout-btn-pendente');

    // Auth Views
    const loginFormSignin = document.getElementById('view-login');
    const loginFormSignup = document.getElementById('view-signup');
    const loginFormForgot = document.getElementById('view-forgot');
    const loginFormReset = document.getElementById('view-reset');

    // Navigation links within Auth
    const linkSignup = document.getElementById('link-signup');
    const linkForgot = document.getElementById('link-forgot');
    const linkLoginFromSignup = document.getElementById('link-login-from-signup');
    const linkLoginFromForgot = document.getElementById('link-login-from-forgot');

    // Forms
    const formSignin = document.getElementById('loginForm');
    const formSignup = document.getElementById('signupForm');
    const formForgot = document.getElementById('forgotForm');

    // Load saved email if any
    const savedEmail = localStorage.getItem('prime_saved_email');
    if (savedEmail) {
        const emailInput = document.getElementById('email');
        const rememberMe = document.getElementById('remember-me');
        if (emailInput) emailInput.value = savedEmail;
        if (rememberMe) rememberMe.checked = true;
    }

    // Input toggles
    const btnTogglePasswordSignin = document.getElementById('togglePassword');
    const inputPasswordSignin = document.getElementById('password');
    const eyeIcon = document.getElementById('eyeIcon');

    const btnTogglePasswordSignup = document.getElementById('togglePasswordSignup');
    const inputPasswordSignup = document.getElementById('signup-password');
    const eyeIconSignup = document.getElementById('eyeIconSignup');

    // View Switching Logic
    const switchAuthView = (viewToShow) => {
        [loginFormSignin, loginFormSignup, loginFormForgot, loginFormReset].forEach(el => {
            if (el) {
                el.classList.add('hidden');
                el.classList.remove('opacity-100', 'scale-100');
                el.classList.add('opacity-0', 'scale-95');
            }
        });

        if (viewToShow) {
            viewToShow.classList.remove('hidden');
            // Small delay to allow display block to apply before animating opacity
            setTimeout(() => {
                viewToShow.classList.remove('opacity-0', 'scale-95');
                viewToShow.classList.add('opacity-100', 'scale-100');
            }, 10);
        }
    };

    if (linkSignup) linkSignup.addEventListener('click', (e) => { e.preventDefault(); switchAuthView(loginFormSignup); });
    if (linkForgot) linkForgot.addEventListener('click', (e) => { e.preventDefault(); switchAuthView(loginFormForgot); });
    if (linkLoginFromSignup) linkLoginFromSignup.addEventListener('click', (e) => { e.preventDefault(); switchAuthView(loginFormSignin); });
    if (linkLoginFromForgot) linkLoginFromForgot.addEventListener('click', (e) => { e.preventDefault(); switchAuthView(loginFormSignin); });

    // New Top Navbar Elements
    const topNavbar = document.getElementById('top-navbar');
    const navDashboardBtn = document.getElementById('nav-dashboard');
    const navCityAnalysisBtn = document.getElementById('nav-city-analysis');
    const navPlanningBtn = document.getElementById('nav-planning-btn');
    const navCommercialHealthBtn = document.getElementById('nav-commercial-health-btn');
    const navBoxesBtn = document.getElementById('nav-boxes-btn');
    const navBranchBtn = document.getElementById('nav-branch-btn');
    const navUploaderBtn = document.getElementById('nav-uploader');
    const navInnovationsBtn = document.getElementById('nav-innovations-btn');
    const navLojaPerfeitaBtn = document.getElementById('nav-loja-perfeita-btn');
    const navEstrelasBtn = document.getElementById('nav-estrelas-btn');
    const navAgendaBtn = document.getElementById('nav-agenda-btn');
    const navGoalsBtn = document.getElementById("nav-goals-btn");
    const navJbpBtn = document.getElementById('nav-jbp-btn');
    // Export UI Logic

    installNavigationRail(document, window);

// Utility function to apply consistent styling to Excel worksheets

    // Utility function to apply consistent styling to Excel worksheets
function applyExcelStyles(ws) {
    if (!ws['!ref']) return;
    const range = XLSX.utils.decode_range(ws['!ref']);

    // Auto-fit columns logic
    const colWidths = [];

    let titleRowIndex = -1;
    let headerRowIndex = range.s.r;

    // Check if first row is a title row (like Positivação Salty Total)
    const firstCell = ws[XLSX.utils.encode_cell({ r: range.s.r, c: range.s.c })];
    if (firstCell && typeof firstCell.v === 'string' && firstCell.v.includes("Positivação Salty Total")) {
        titleRowIndex = range.s.r;
        headerRowIndex = range.s.r + 1;
    }

    for (let C = range.s.c; C <= range.e.c; ++C) {
        let maxLen = 0;

        for (let R = range.s.r; R <= range.e.r; ++R) {
            const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
            const cell = ws[cellAddress];

            if (!cell) continue;

            if (R === titleRowIndex) {
                // Title row for Ranking de Categorias
                cell.s = {
                    font: { bold: true, sz: 14, color: { rgb: "333333" } },
                    alignment: { vertical: "center", horizontal: "center" }
                };
            } else if (R === headerRowIndex) {
                // Header row
                cell.s = {
                    font: { bold: true, color: { rgb: "FFFFFF" } },
                    fill: { fgColor: { rgb: "4F81BD" } },
                    alignment: { vertical: "center", horizontal: "center" },
                    border: {
                        top: { style: "thin", color: { rgb: "CCCCCC" } },
                        bottom: { style: "thin", color: { rgb: "CCCCCC" } },
                        left: { style: "thin", color: { rgb: "CCCCCC" } },
                        right: { style: "thin", color: { rgb: "CCCCCC" } }
                    }
                };
            } else {
                // Data rows
                let isNumber = typeof cell.v === 'number';
                let isPercentage = false;

                if (typeof cell.v === 'string') {
                    // Try to coerce strings that are percentages
                    if (cell.v.endsWith('%')) {
                        const parsed = parseFloat(cell.v.replace('%', '').replace(',', '.'));
                        if (!isNaN(parsed)) {
                            isNumber = true;
                            isPercentage = true;
                            cell.v = parsed / 100;
                            cell.t = 'n';
                        }
                    } else if (/^[0-9.,-]+$/.test(cell.v.trim())) {
                         if (!isNaN(parseFloat(cell.v.replace(/\\./g, '').replace(',', '.'))) && !isNaN(cell.v.replace(/[.,]/g, ''))) {
                             isNumber = true;
                         }
                    }
                }

                // Base style for data cell
                let cellStyle = {
                    alignment: { vertical: "center" },
                    border: {
                        top: { style: "thin", color: { rgb: "E5E7EB" } },
                        bottom: { style: "thin", color: { rgb: "E5E7EB" } },
                        left: { style: "thin", color: { rgb: "E5E7EB" } },
                        right: { style: "thin", color: { rgb: "E5E7EB" } }
                    }
                };

                if (isNumber) {
                    cellStyle.font = { italic: true, color: { rgb: "333333" } };
                    cellStyle.alignment.horizontal = "right";
                } else if (typeof cell.v === 'string') {
                    cellStyle.font = { bold: true, color: { rgb: "1F2937" } };
                    cellStyle.alignment.horizontal = "left";
                }

                if(isPercentage) {
                   cellStyle.numFmt = "0.0%";
                }

                cell.s = cellStyle;
            }

            // Calculate column width based on content length
            let cellText = cell.v ? String(cell.v) : "";
            if (R === titleRowIndex) cellText = ""; // Don't let title row define column width
            if (cellText.length > maxLen) {
                maxLen = cellText.length;
            }
        }

        // Add some padding to the width
        colWidths[C] = { wch: maxLen + 2 };
    }

    ws['!cols'] = colWidths;
}
function getActiveExportView() {
        let activeView = null;
        let viewName = 'Export';
        const views = [
            { id: 'main-dashboard-view', navId: 'nav-dashboard', name: 'Visao Geral' },
            { id: 'city-view', navId: 'nav-city-analysis', name: 'Share' },
            { id: 'boxes-view', navId: 'nav-boxes-btn', name: 'Cobertura' },
            { id: 'branch-view', navId: 'nav-branch-btn', name: 'Filiais' },
            { id: 'comparison-view', navId: 'nav-comparativo-btn', name: 'Comparativo' },
            { id: 'innovations-month-view', navId: 'nav-innovations-btn', name: 'Inovacoes' },
            { id: 'loja-perfeita-view', navId: 'nav-loja-perfeita-btn', name: 'Loja Perfeita' },
            { id: 'estrelas-view', navId: 'nav-estrelas-btn', name: 'Estrelas' },
            { id: 'agenda-view', navId: 'nav-agenda-btn', name: 'Agenda' },
            { id: "goals-view", navId: "nav-goals-btn", name: "Metas" },
            { id: 'jbp-view', navId: 'nav-jbp-btn', name: 'JBP' }
        ];

        for (const view of views) {
            const navEl = document.getElementById(view.navId);
            const viewEl = document.getElementById(view.id);
            if (navEl && navEl.classList.contains('active') && viewEl && !viewEl.classList.contains('hidden')) {
                activeView = viewEl;
                viewName = view.name;
                break;
            }
        }
        return { activeView, viewName };
    }

    // --- EXPORT EXCEL LOGIC ---
    const exportExcelBtn = document.getElementById('export-excel-btn');
    if (exportExcelBtn) {
        exportExcelBtn.addEventListener('click', () => {
            const { activeView, viewName } = getActiveExportView();

            if (!activeView) {
                alert('Nenhuma visualização ativa encontrada para exportar.');
                return;
            }

            // Find all visible tables
            const tables = activeView.querySelectorAll('table:not(.hidden)');
            if (tables.length === 0) {
                alert('Nenhuma tabela encontrada na tela atual para exportar ao Excel.');
                return;
            }

            // Show loading state
            const originalHtml = setElementLoading(exportExcelBtn, exportExcelBtn, ' Gerando...');

            try {
                // Initialize a new workbook
                const wb = XLSX.utils.book_new();

                let sheetCounter = 1;
                tables.forEach((table, index) => {
                    // Filter out hidden rows entirely so they aren't parsed
                    const clonedTable = table.cloneNode(true);
                    const hiddenRows = clonedTable.querySelectorAll('.hidden, [style*="display: none"]');
                    hiddenRows.forEach(row => row.parentNode.removeChild(row));
                    

                    // Add "Positivação Salty Total" for Ranking de Categorias
                    if (table.id === 'city-category-ranking-table') {
                        const elTotalSalty = document.getElementById('city-total-salty-pos');
                        if (elTotalSalty && elTotalSalty.textContent) {
                            const thead = clonedTable.querySelector('thead');
                            if (thead) {
                                const tr = document.createElement('tr');
                                const th = document.createElement('th');
                                th.colSpan = 3; // There are 3 columns in this table
                                th.textContent = `Positivação Salty Total: ${elTotalSalty.textContent}`;
                                // Let's add a special class so we can style it in applyExcelStyles
                                th.className = 'excel-title-row';
                                tr.appendChild(th);
                                thead.insertBefore(tr, thead.firstChild);
                            }
                        }
                    }

                    // Sanitize text if there are icons or complex formatting
                    const thTdElements = clonedTable.querySelectorAll('th, td');
                    thTdElements.forEach(cell => {
                        // Extract plain text to avoid extracting HTML attributes
                        // ⚡ Bolt Optimization: Use textContent instead of innerText to prevent expensive layout thrashing in cloned nodes
                        const text = cell.textContent;
                        // For numbers with R$ or formatting, excel might prefer strings that look like numbers
                        cell.textContent = text.trim();
                    });

                    // Generate worksheet
                    const ws = XLSX.utils.table_to_sheet(clonedTable, { raw: true });
                    
                    // Apply styles
                    applyExcelStyles(ws);

                    // Name the sheet
                    let sheetName = `Tabela ${sheetCounter}`;
                    // Attempt to find a title above the table
                    const prevElement = table.previousElementSibling;
                    if (prevElement && prevElement.tagName.match(/^H[1-6]$/i) && prevElement.textContent) {
                         sheetName = prevElement.textContent.substring(0, 30).trim(); // Max 31 chars for Excel sheet name
                    } else if (table.id) {
                         sheetName = table.id.replace(/[-_]/g, ' ').substring(0, 30);
                    }
                    
                    // Ensure unique sheet name
                    let baseName = sheetName;
                    let dupCounter = 1;
                    while (wb.SheetNames.includes(sheetName)) {
                        sheetName = `${baseName.substring(0, 25)} (${dupCounter})`;
                        dupCounter++;
                    }

                    XLSX.utils.book_append_sheet(wb, ws, sheetName);
                    sheetCounter++;
                });

                // Write file
                XLSX.writeFile(wb, `${viewName}_${new Date().toISOString().split('T')[0]}.xlsx`);

            } catch (err) {
                AppLog.error("Erro ao gerar Excel:", err);
                alert("Ocorreu um erro ao gerar o Excel. Tente novamente.");
            } finally {
                restoreElementState(exportExcelBtn, exportExcelBtn, originalHtml);
            }
        });
    }


    // --- EXPORT PDF LOGIC ---
    const exportPdfBtn = document.getElementById('export-pdf-btn');
    if (exportPdfBtn) {
        exportPdfBtn.addEventListener('click', async () => {
            // Hide dropdown
            // Find currently active view
            const { activeView } = getActiveExportView();

            if (!activeView) {
                alert('Nenhuma visualização ativa encontrada para exportar.');
                return;
            }

            // Show loading state on button
            const originalHtml = setElementLoading(exportPdfBtn, exportPdfBtn, ' Gerando...');

            let headerEl = null;
            try {
                // Obter título da view ativa
                let viewTitle = 'Dashboard de Vendas';
                const activeNav = document.querySelector('.nav-link.active');
                if (activeNav) {
                    // Remover ícones ou texto extra do botão de nav se houver
                    viewTitle = activeNav.textContent.trim();
                }
                
                // Criar cabeçalho customizado para o PDF
                const currentDate = new Date().toLocaleString('pt-BR');
                headerEl = document.createElement('div');
                headerEl.className = 'pdf-header-export mb-6 pb-4 border-b border-white/10 flex justify-between items-center';
                headerEl.innerHTML = `
                    <div>
                        <h1 class="text-2xl font-bold text-white">${escapeHtml(viewTitle)}</h1>
                        <p class="text-sm text-slate-400">Dados obtidos via banco de dados</p>
                    </div>
                    <div class="text-right">
                        <p class="text-sm text-slate-300 font-medium">PRIME | Distribuição</p>
                        <p class="text-xs text-slate-500">Gerado em: ${escapeHtml(currentDate)}</p>
                    </div>
                `;
                
                // Inserir cabeçalho no topo da view
                activeView.insertBefore(headerEl, activeView.firstChild);

                                // Add a temporary class first so that the browser calculates the true size of the view with PDF padding applied
                activeView.classList.add('pdf-exporting');

                // Allow a tiny reflow tick for CSS to apply (specifically padding and width changes)
                await new Promise(resolve => setTimeout(resolve, 50));

                // Now calculate the true dimensions required, including the 40px padding from CSS
                // We use scrollWidth/scrollHeight to capture everything even if it overflows the viewport
                const width = Math.max(activeView.scrollWidth, activeView.offsetWidth);
                const height = Math.max(activeView.scrollHeight, activeView.offsetHeight);

                // Determine layout sizes and prepare for high-res single page export
                const opt = {
                    margin:       0, // We handle margins via CSS padding on .pdf-exporting
                    filename:     `export_${new Date().toISOString().split('T')[0]}.pdf`,
                    image:        { type: 'jpeg', quality: 0.98 },
                    html2canvas:  { 
                        scale: 2,
                        useCORS: true, 
                        logging: false,
                        x: 0,
                        y: 0,
                        scrollX: 0,
                        scrollY: 0,
                        windowWidth: width,
                        windowHeight: height,
                        width: width,   // Explicitly tell canvas to render this width
                        height: height, // Explicitly tell canvas to render this height
                        backgroundColor: '#131217'
                    },
                    jsPDF:        {
                        unit: 'px',
                        format: [width, height],
                        orientation: width > height ? 'landscape' : 'portrait',
                        hotfixes: ["px_scaling"] // Fixes some resolution/scaling bugs in jsPDF
                    }
                };

                await html2pdf().set(opt).from(activeView).save();
                
            } catch (err) {
                AppLog.error("Erro ao gerar PDF:", err);
                alert("Ocorreu um erro ao gerar o PDF. Tente novamente.");
            } finally {
                // Remover cabeçalho customizado
                if (headerEl && headerEl.parentNode) {
                    headerEl.parentNode.removeChild(headerEl);
                }
                
                // Restore button state
                restoreElementState(exportPdfBtn, exportPdfBtn, originalHtml);
                if (activeView) activeView.classList.remove('pdf-exporting');
            }
        });
    }
    window.addEventListener('resize', () => {

    });
    const navComparativoBtn = document.getElementById('nav-comparativo-btn');
    const profileMenuBtn = document.getElementById('profile-menu-btn');
    const profileDropdown = document.getElementById('profile-dropdown');
    const profileDropdownName = document.getElementById('profile-dropdown-name');
    const profileDropdownRole = document.getElementById('profile-dropdown-role');
    const profileCommercialContactsBtn = document.getElementById('profile-commercial-contacts-btn');

    // Profile Dropdown Logic
    if (profileMenuBtn && profileDropdown) {
        profileMenuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            profileDropdown.classList.toggle('hidden');
            const isHidden = profileDropdown.classList.contains('hidden');
            profileMenuBtn.setAttribute('aria-expanded', (!isHidden).toString());
        });

        document.addEventListener('click', (e) => {
            if (!profileDropdown.contains(e.target) && !profileMenuBtn.contains(e.target)) {
                profileDropdown.classList.add('hidden');
                profileMenuBtn.setAttribute('aria-expanded', 'false');
            }
        });
    }

    profileCommercialContactsBtn?.addEventListener('click', () => {
        profileDropdown?.classList.add('hidden');
        if (String(window.userRole || '').trim().toLowerCase() === 'adm') void renderView('commercial-contacts');
    });

    // Views
    const dashboardContainer = document.getElementById('dashboard-container');
    const uploaderModal = document.getElementById('uploader-modal');
    const innovationsMonthView = document.getElementById('innovations-month-view');
    const lojaPerfeitaView = document.getElementById('loja-perfeita-view');
    const planningView = document.getElementById('planning-view');
    const planningRoot = document.getElementById('planning-content');
    const planningPanel = createPlanningPanel({root: planningRoot, client: supabase});
    const expensesView = document.getElementById('expenses-view');
    const commercialContactsView = document.getElementById('commercial-contacts-view');
    const navExpensesBtn = document.getElementById('nav-expenses-btn');
    const expensesPanel = createExpensePanel({root: expensesView, client: supabase});
    const commercialHealthView = document.getElementById('commercial-health-view');
    const healthRoot = document.getElementById('commercial-health-content');
    const commercialHealthPanel = createCommercialHealthPanel({root: healthRoot, client: supabase});
    const estrelasView = document.getElementById('estrelas-view');
    const agendaView = document.getElementById('agenda-view');
    const jbpView = document.getElementById('jbp-view');
    
    const closeUploaderBtn = document.getElementById('close-uploader-btn');

    // Dashboard Internal Views
    const mainDashboardView = document.getElementById('main-dashboard-view');
    const mainDashboardHeader = document.getElementById('main-dashboard-header');
    const mainDashboardContent = document.getElementById('main-dashboard-content');
    const cityView = document.getElementById('city-view');
    const boxesView = document.getElementById('boxes-view'); // New Boxes View
    const branchView = document.getElementById('branch-view');
    const comparisonView = document.getElementById('comparison-view'); // New

    // Buttons in Dashboard
    const clearFiltersBtn = document.getElementById('clear-filters-btn');
    const calendarBtn = document.getElementById('calendar-btn'); // New Calendar Button
    const chartToggleBtn = document.getElementById('chart-toggle-btn'); // Chart Mode Toggle

    // Toggle Secondary KPIs
    const toggleSecondaryKpisBtn = document.getElementById('toggle-secondary-kpis-btn');
    const secondaryKpiRow = document.getElementById('secondary-kpi-row');
    const toggleKpiIcon = document.getElementById('toggle-kpi-icon');

    // --- Filter Element Declarations (Hoisted to top of DOMContentLoaded) ---
    // Dashboard Filters
    const anoFilter = document.getElementById('ano-filter');
    const mesFilter = document.getElementById('mes-filter');
    const filialFilterBtn = document.getElementById('filial-filter-btn');
    const filialFilterDropdown = document.getElementById('filial-filter-dropdown');
    const cidadeFilterBtn = document.getElementById('cidade-filter-btn');
    const cidadeFilterDropdown = document.getElementById('cidade-filter-dropdown');
    const cidadeFilterList = document.getElementById('cidade-filter-list');
    const cidadeFilterSearch = document.getElementById('cidade-filter-search');
    const supervisorFilterBtn = document.getElementById('supervisor-filter-btn');
    const supervisorFilterDropdown = document.getElementById('supervisor-filter-dropdown');
    const vendedorFilterBtn = document.getElementById('vendedor-filter-btn');
    const vendedorFilterDropdown = document.getElementById('vendedor-filter-dropdown');
    const vendedorFilterList = document.getElementById('vendedor-filter-list');
    const vendedorFilterSearch = document.getElementById('vendedor-filter-search');
    const fornecedorFilterBtn = document.getElementById('fornecedor-filter-btn');
    const fornecedorFilterDropdown = document.getElementById('fornecedor-filter-dropdown');
    const fornecedorFilterList = document.getElementById('fornecedor-filter-list');
    const fornecedorFilterSearch = document.getElementById('fornecedor-filter-search');
    const tipovendaFilterBtn = document.getElementById('tipovenda-filter-btn');
    const tipovendaFilterDropdown = document.getElementById('tipovenda-filter-dropdown');
    const redeFilterBtn = document.getElementById('rede-filter-btn');
    const redeFilterDropdown = document.getElementById('rede-filter-dropdown');
    const redeFilterList = document.getElementById('rede-filter-list');
    const redeFilterSearch = document.getElementById('rede-filter-search');
    const categoriaFilterBtn = document.getElementById('categoria-filter-btn');
    const categoriaFilterDropdown = document.getElementById('categoria-filter-dropdown');
    const categoriaFilterList = document.getElementById('categoria-filter-list');
    const categoriaFilterSearch = document.getElementById('categoria-filter-search');

    // Boxes Filter Elements
    const boxesCategoriaFilterBtn = document.getElementById('boxes-categoria-filter-btn');
    const boxesCategoriaFilterDropdown = document.getElementById('boxes-categoria-filter-dropdown');
    const boxesCategoriaFilterList = document.getElementById('boxes-categoria-filter-list');
    const boxesCategoriaFilterSearch = document.getElementById('boxes-categoria-filter-search');

    const boxesAnoFilter = document.getElementById('boxes-ano-filter');
    const boxesMesFilter = document.getElementById('boxes-mes-filter');
    const boxesFilialFilterBtn = document.getElementById('boxes-filial-filter-btn');
    const boxesFilialFilterDropdown = document.getElementById('boxes-filial-filter-dropdown');
    const boxesProdutoFilterBtn = document.getElementById('boxes-produto-filter-btn');
    const boxesProdutoFilterDropdown = document.getElementById('boxes-produto-filter-dropdown');
    const boxesProdutoFilterList = document.getElementById('boxes-produto-filter-list');
    const boxesProdutoFilterSearch = document.getElementById('boxes-produto-filter-search');
    const boxesSupervisorFilterBtn = document.getElementById('boxes-supervisor-filter-btn');
    const boxesSupervisorFilterDropdown = document.getElementById('boxes-supervisor-filter-dropdown');
    const boxesVendedorFilterBtn = document.getElementById('boxes-vendedor-filter-btn');
    const boxesVendedorFilterDropdown = document.getElementById('boxes-vendedor-filter-dropdown');
    const boxesVendedorFilterList = document.getElementById('boxes-vendedor-filter-list');
    const boxesVendedorFilterSearch = document.getElementById('boxes-vendedor-filter-search');
    const boxesFornecedorFilterBtn = document.getElementById('boxes-fornecedor-filter-btn');
    const boxesFornecedorFilterDropdown = document.getElementById('boxes-fornecedor-filter-dropdown');
    const boxesFornecedorFilterList = document.getElementById('boxes-fornecedor-filter-list');
    const boxesFornecedorFilterSearch = document.getElementById('boxes-fornecedor-filter-search');
    const boxesCidadeFilterBtn = document.getElementById('boxes-cidade-filter-btn');
    const boxesCidadeFilterDropdown = document.getElementById('boxes-cidade-filter-dropdown');
    const boxesCidadeFilterList = document.getElementById('boxes-cidade-filter-list');
    const boxesCidadeFilterSearch = document.getElementById('boxes-cidade-filter-search');
    const boxesTipovendaFilterBtn = document.getElementById('boxes-tipovenda-filter-btn');
    const boxesTipovendaFilterDropdown = document.getElementById('boxes-tipovenda-filter-dropdown');
    const boxesRedeFilterBtn = document.getElementById('boxes-rede-filter-btn');
    const boxesRedeFilterDropdown = document.getElementById('boxes-rede-filter-dropdown');
    const boxesRedeFilterList = document.getElementById('boxes-rede-filter-list');
    const boxesRedeFilterSearch = document.getElementById('boxes-rede-filter-search');
    const boxesClearFiltersBtn = document.getElementById('boxes-clear-filters-btn');
    const boxesTrendToggleBtn = document.getElementById('boxes-trend-toggle-btn');
    // Boxes Export
    const boxesExportBtn = document.getElementById('boxes-export-btn');
    const boxesExportDropdown = document.getElementById('boxes-export-dropdown');
    const boxesExportExcelBtn = document.getElementById('boxes-export-excel');
    const boxesExportPdfBtn = document.getElementById('boxes-export-pdf');

    // City View Filter Logic
    const cityFilialFilterBtn = document.getElementById('city-filial-filter-btn');
    const cityFilialFilterDropdown = document.getElementById('city-filial-filter-dropdown');
    const cityAnoFilter = document.getElementById('city-ano-filter');
    const cityMesFilter = document.getElementById('city-mes-filter');
    const cityCidadeFilterBtn = document.getElementById('city-cidade-filter-btn');
    const cityCidadeFilterDropdown = document.getElementById('city-cidade-filter-dropdown');
    const cityCidadeFilterList = document.getElementById('city-cidade-filter-list');
    const cityCidadeFilterSearch = document.getElementById('city-cidade-filter-search');
    const citySupervisorFilterBtn = document.getElementById('city-supervisor-filter-btn');
    const citySupervisorFilterDropdown = document.getElementById('city-supervisor-filter-dropdown');
    const cityVendedorFilterBtn = document.getElementById('city-vendedor-filter-btn');
    const cityVendedorFilterDropdown = document.getElementById('city-vendedor-filter-dropdown');
    const cityVendedorFilterList = document.getElementById('city-vendedor-filter-list');
    const cityVendedorFilterSearch = document.getElementById('city-vendedor-filter-search');
    const cityFornecedorFilterBtn = document.getElementById('city-fornecedor-filter-btn');
    const cityFornecedorFilterDropdown = document.getElementById('city-fornecedor-filter-dropdown');
    const cityFornecedorFilterList = document.getElementById('city-fornecedor-filter-list');
    const cityFornecedorFilterSearch = document.getElementById('city-fornecedor-filter-search');
    const citySegmentacaoFilterBtn = document.getElementById('city-segmentacao-filter-btn');
    const citySegmentacaoFilterDropdown = document.getElementById('city-segmentacao-filter-dropdown');
    const citySegmentacaoFilterList = document.getElementById('city-segmentacao-filter-list');
    const citySegmentacaoFilterSearch = document.getElementById('city-segmentacao-filter-search');
    const cityRedeFilterBtn = document.getElementById('city-rede-filter-btn');
    const cityRedeFilterDropdown = document.getElementById('city-rede-filter-dropdown');
    const cityRedeFilterList = document.getElementById('city-rede-filter-list');
    const cityRedeFilterSearch = document.getElementById('city-rede-filter-search');
    const cityTipovendaFilterBtn = document.getElementById('city-tipovenda-filter-btn');
    const cityTipovendaFilterDropdown = document.getElementById('city-tipovenda-filter-dropdown');
    const cityClearFiltersBtn = document.getElementById('city-clear-filters-btn');

    const cityCategoriaFilterBtn = document.getElementById('city-categoria-filter-btn');
    const cityCategoriaFilterDropdown = document.getElementById('city-categoria-filter-dropdown');
    const cityCategoriaFilterList = document.getElementById('city-categoria-filter-list');
    const cityCategoriaFilterSearch = document.getElementById('city-categoria-filter-search');

    // Branch View Logic
    const branchFilialFilterBtn = document.getElementById('branch-filial-filter-btn');
    const branchFilialFilterDropdown = document.getElementById('branch-filial-filter-dropdown');
    const branchAnoFilter = document.getElementById('branch-ano-filter');
    const branchMesFilter = document.getElementById('branch-mes-filter');
    const branchCidadeFilterBtn = document.getElementById('branch-cidade-filter-btn');
    const branchCidadeFilterDropdown = document.getElementById('branch-cidade-filter-dropdown');
    const branchCidadeFilterList = document.getElementById('branch-cidade-filter-list');
    const branchCidadeFilterSearch = document.getElementById('branch-cidade-filter-search');
    const branchSupervisorFilterBtn = document.getElementById('branch-supervisor-filter-btn');
    const branchSupervisorFilterDropdown = document.getElementById('branch-supervisor-filter-dropdown');
    const branchVendedorFilterBtn = document.getElementById('branch-vendedor-filter-btn');
    const branchVendedorFilterDropdown = document.getElementById('branch-vendedor-filter-dropdown');
    const branchVendedorFilterList = document.getElementById('branch-vendedor-filter-list');
    const branchVendedorFilterSearch = document.getElementById('branch-vendedor-filter-search');
    const branchFornecedorFilterBtn = document.getElementById('branch-fornecedor-filter-btn');
    const branchFornecedorFilterDropdown = document.getElementById('branch-fornecedor-filter-dropdown');
    const branchFornecedorFilterList = document.getElementById('branch-fornecedor-filter-list');
    const branchFornecedorFilterSearch = document.getElementById('branch-fornecedor-filter-search');
    const branchRedeFilterBtn = document.getElementById('branch-rede-filter-btn');
    const branchRedeFilterDropdown = document.getElementById('branch-rede-filter-dropdown');
    const branchRedeFilterList = document.getElementById('branch-rede-filter-list');
    const branchRedeFilterSearch = document.getElementById('branch-rede-filter-search');
    const branchTipovendaFilterBtn = document.getElementById('branch-tipovenda-filter-btn');
    const branchTipovendaFilterDropdown = document.getElementById('branch-tipovenda-filter-dropdown');
    const branchClearFiltersBtn = document.getElementById('branch-clear-filters-btn');
    const branchCalendarBtn = document.getElementById('branch-calendar-btn');
    const branchChartToggleBtn = document.getElementById('branch-chart-toggle-btn');

    const branchCategoriaFilterBtn = document.getElementById('branch-categoria-filter-btn');
    const branchCategoriaFilterDropdown = document.getElementById('branch-categoria-filter-dropdown');
    const branchCategoriaFilterList = document.getElementById('branch-categoria-filter-list');
    const branchCategoriaFilterSearch = document.getElementById('branch-categoria-filter-search');

    // Comparison View Filters
    const comparisonAnoFilter = document.getElementById('comparison-ano-filter');
    const comparisonMesFilter = document.getElementById('comparison-mes-filter');
    const comparisonSupervisorFilterBtn = document.getElementById('comparison-supervisor-filter-btn');
    const comparisonSupervisorFilterDropdown = document.getElementById('comparison-supervisor-filter-dropdown');
    const comparisonVendedorFilterBtn = document.getElementById('comparison-vendedor-filter-btn');
    const comparisonVendedorFilterDropdown = document.getElementById('comparison-vendedor-filter-dropdown');
    const comparisonSupplierFilterBtn = document.getElementById('comparison-supplier-filter-btn');
    const comparisonSupplierFilterDropdown = document.getElementById('comparison-supplier-filter-dropdown');
    const comparisonProductFilterBtn = document.getElementById('comparison-product-filter-btn');
    const comparisonProductFilterDropdown = document.getElementById('comparison-product-filter-dropdown');
    const comparisonTipoVendaFilterBtn = document.getElementById('comparison-tipo-venda-filter-btn');
    const comparisonTipoVendaFilterDropdown = document.getElementById('comparison-tipo-venda-filter-dropdown');
    const comparisonRedeFilterBtn = document.getElementById('comparison-rede-filter-btn');
    const comparisonRedeFilterDropdown = document.getElementById('comparison-rede-filter-dropdown');
    const comparisonRedeFilterList = document.getElementById('comparison-rede-filter-list');
    const comparisonRedeFilterSearch = document.getElementById('comparison-rede-filter-search');
    const comparisonFilialFilterBtn = document.getElementById('comparison-filial-filter-btn');
    const comparisonFilialFilterDropdown = document.getElementById('comparison-filial-filter-dropdown');
    const comparisonCityFilterBtn = document.getElementById('comparison-city-filter-btn');
    const comparisonCityFilterDropdown = document.getElementById('comparison-city-filter-dropdown');
    const comparisonCityFilterList = document.getElementById('comparison-city-filter-list');
    const comparisonCityFilterSearch = document.getElementById('comparison-city-filter-search');
    const comparisonCategoriaFilterBtn = document.getElementById('comparison-categoria-filter-btn');
    const comparisonCategoriaFilterDropdown = document.getElementById('comparison-categoria-filter-dropdown');
    const clearComparisonFiltersBtn = document.getElementById('clear-comparison-filters-btn');
    const comparisonPastaFilter = document.getElementById('comparison-pasta-filter');
    const comparisonTendencyToggle = document.getElementById('comparison-tendency-toggle');
    const toggleWeeklyBtn = document.getElementById('toggle-weekly-btn');
    const toggleMonthlyBtn = document.getElementById('toggle-monthly-btn');
    const comparisonChartTitle = document.getElementById('comparison-chart-title');
    const weeklyComparisonChartContainer = document.getElementById('weeklyComparisonChartContainer');
    const monthlyComparisonChartContainer = document.getElementById('monthlyComparisonChartContainer');
    const toggleMonthlyFatBtn = document.getElementById('toggle-monthly-fat-btn');
    const toggleMonthlyClientsBtn = document.getElementById('toggle-monthly-clients-btn');

    if(toggleSecondaryKpisBtn && secondaryKpiRow) {
        toggleSecondaryKpisBtn.addEventListener('click', () => {
            secondaryKpiRow.classList.toggle('hidden');
            const isHidden = secondaryKpiRow.classList.contains('hidden');
            toggleSecondaryKpisBtn.setAttribute('aria-expanded', (!isHidden).toString());

            // Icon Paths
            const plusPath = "M12 4v16m8-8H4"; // Heroicons Plus
            const minusPath = "M20 12H4"; // Heroicons Minus

            // Update Icon
            if(toggleKpiIcon) {
                updateSvgPaths(toggleKpiIcon, [isHidden ? plusPath : minusPath]);
            }
        });
    }

    
    // Presentation Modal Elements
    const presentationBtn = document.getElementById('nav-presentation-btn');
    const presentationModal = document.getElementById('presentation-selector-modal');
    const presentationBackdrop = document.getElementById('presentation-modal-backdrop');
    const closePresentationBtn = document.getElementById('close-presentation-modal-btn');
    const generatePresentationBtn = document.getElementById('generate-presentation-btn');
    const presentationAnoSelect = document.getElementById('presentation-ano-select');
    const presentationMesSelect = document.getElementById('presentation-mes-select');

    const promoterClosingFile = document.getElementById('presentation-promoters-file');
    const promoterClosingStatus = document.getElementById('presentation-promoters-status');
    const promoterClosingHint = 'Use o Excel mensal exportado no Dash de Promotores.';
    promoterClosingFile?.addEventListener('change', () => {
        promoterClosingStatus.textContent = promoterClosingFile.files[0]?.name || promoterClosingHint;
    });

    let presentationAvailableFilters = null;

    async function loadPresentationFilters() {
        if (!presentationAvailableFilters) {
             const { data, error } = await supabase.rpc('get_dashboard_filters', {
                p_filial: [], p_cidade: [], p_supervisor: [], p_vendedor: [],
                p_fornecedor: [], p_ano: null, p_mes: null, p_tipovenda: [], p_rede: [], p_categoria: []
            });
            if (error) {
                AppLog.error('Error fetching filters for presentation modal', error);
                window.showToast('error', 'Erro ao carregar filtros');
                return;
            }
            presentationAvailableFilters = data;
        }

        // Populate Years
        presentationAnoSelect.innerHTML = '<option value="">Selecione o Ano</option>';
        if (presentationAvailableFilters.anos) {
            presentationAvailableFilters.anos.forEach(ano => {
                const opt = document.createElement('option');
                opt.value = ano;
                opt.textContent = ano;
                presentationAnoSelect.appendChild(opt);
            });
        }
    }

    function openPresentationModal() {
        presentationModal.classList.remove('hidden');
        loadPresentationFilters();
    }

    function closePresentationModal() {
        presentationModal.classList.add('hidden');
        if (promoterClosingFile) {
            promoterClosingFile.value = '';
            promoterClosingStatus.textContent = promoterClosingHint;
        }
        presentationAnoSelect.value = '';
        presentationMesSelect.innerHTML = '<option value="">Selecione o Ano Primeiro</option>';
        presentationMesSelect.disabled = true;
        generatePresentationBtn.disabled = true;
    }

    if (presentationBtn) presentationBtn.addEventListener('click', openPresentationModal);
    if (closePresentationBtn) closePresentationBtn.addEventListener('click', closePresentationModal);
    if (presentationBackdrop) presentationBackdrop.addEventListener('click', closePresentationModal);

    if (presentationAnoSelect) {
        presentationAnoSelect.addEventListener('change', async (e) => {
            const ano = e.target.value;
            presentationMesSelect.disabled = !ano;
            generatePresentationBtn.disabled = !ano || !presentationMesSelect.value;
            
            if (ano) {
                presentationMesSelect.innerHTML = '<option value="">Carregando...</option>';
                // Fetch months available for this year efficiently bypassing 1000 row limits
                const monthChecks = Array.from({length: 12}, (_, i) => i + 1).map(async (m) => {
                    const { data, error } = await supabase.from('cache_filters')
                        .select('mes')
                        .eq('ano', ano)
                        .eq('mes', m)
                        .limit(1);
                    return (!error && data && data.length > 0) ? m : null;
                });
                
                const results = await Promise.all(monthChecks);
                const distinctMonths = results.filter(m => m !== null).sort((a, b) => b - a);
                
                presentationMesSelect.innerHTML = '<option value="">Selecione o Mês</option>';
                const monthNames = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
                
                distinctMonths.forEach(mes => {
                    const opt = document.createElement('option');
                    opt.value = mes;
                    opt.textContent = monthNames[mes - 1];
                    presentationMesSelect.appendChild(opt);
                });
            } else {
                presentationMesSelect.innerHTML = '<option value="">Selecione o Ano Primeiro</option>';
                presentationMesSelect.disabled = true;
            }
        });
    }

    if (presentationMesSelect) {
        presentationMesSelect.addEventListener('change', (e) => {
            generatePresentationBtn.disabled = !presentationAnoSelect.value || !e.target.value;
        });
    }

    if (generatePresentationBtn) {
        generatePresentationBtn.addEventListener('click', async () => {
            const ano = presentationAnoSelect.value;
            const mes = presentationMesSelect.value;
            if (!ano || !mes) return;
            const url = 'presentation.html?' + new URLSearchParams({ano, mes});
            const file = promoterClosingFile?.files[0];
            if (!file) {
                window.open(url, '_blank');
                closePresentationModal();
                return;
            }
            const tab = window.open('', '_blank');
            if (!tab) {
                promoterClosingStatus.textContent = 'Permita pop-ups para abrir a apresentação.';
                return;
            }
            generatePresentationBtn.disabled = true;
            promoterClosingStatus.textContent = 'Lendo o fechamento de promotores…';
            try {
                const {readPromoterClosing, promoterClosingKey} = await import('./presentation-promoters.mjs?v=8');
                if (!/\.xlsx$/i.test(file.name)) throw new Error('Selecione um arquivo .xlsx.');
                if (file.size > 30 * 1024 * 1024) throw new Error('O Excel deve ter até 30 MB.');
                let workbook;
                try {
                    workbook = XLSX.read(await file.arrayBuffer(), {type: 'array'});
                } catch {
                    throw new Error('Não foi possível abrir esse Excel. Exporte novamente pelo Dash de Promotores.');
                }
                const closing = readPromoterClosing(workbook, XLSX, ano, mes);
                tab.sessionStorage.setItem(promoterClosingKey, JSON.stringify(closing));
                tab.location.replace(url + '&promotores=1');
                closePresentationModal();
            } catch (error) {
                tab.close();
                promoterClosingStatus.textContent = error.message;
            } finally {
                generatePresentationBtn.disabled = !presentationAnoSelect.value || !presentationMesSelect.value;
            }
        });
    }


    // Calendar Modal Elements
    const calendarModal = document.getElementById('calendar-modal');
    const calendarModalBackdrop = document.getElementById('calendar-modal-backdrop');
    const closeCalendarModalBtn = document.getElementById('close-calendar-modal-btn');
    const calendarModalContent = document.getElementById('calendar-modal-content');
    // For comparison view:
    const comparisonHolidayPickerBtn = document.getElementById('comparison-holiday-picker-btn');

    // Uploader Elements
    const salesPrevYearInput = document.getElementById('sales-prev-year-input');
    const salesCurrYearInput = document.getElementById('sales-curr-year-input');
    const salesCurrMonthInput = document.getElementById('sales-curr-month-input');
    const clientsFileInput = document.getElementById('clients-file-input');
    const routeFileInput = document.getElementById('route-file-input');
    const productsFileInput = document.getElementById('products-file-input');
    const generateBtn = document.getElementById('generate-btn');
    const statusContainer = document.getElementById('status-container');
    const statusText = document.getElementById('status-text');
    const progressBar = document.getElementById('progress-bar');
    const missingBranchesNotification = document.getElementById('missing-branches-notification');

    // --- Auth Logic ---
    const telaLoading = document.getElementById('tela-loading');
    const telaPendente = document.getElementById('tela-pendente');

    // UI Functions
    const showScreen = (screenId) => {
        // Hide all auth/app screens first
        [loginView, telaLoading, telaPendente, appLayout].forEach(el => el?.classList.add('hidden'));
        
        // Ensure topNavbar is hidden by default on auth screens
        if (topNavbar) topNavbar.classList.add('hidden');
        
        if (screenId) {
            const screen = document.getElementById(screenId);
            screen?.classList.remove('hidden');

            // If showing the login view container, explicitly set it back to the signin view
            if (screenId === 'login-view') {
                switchAuthView(loginFormSignin);
            }

            // Ensure Top Nav is visible if authenticated and in app
            if (screenId === 'app-layout' && topNavbar) {
                topNavbar.classList.remove('hidden');
            }
        }
    };

    // --- Cache (IndexedDB) Logic ---
    const DB_NAME = 'PrimeDashboardDB';
    const STORE_NAME = 'data_store';
    const DB_VERSION = 1;

    // --- URL Routing & Filter Persistence Logic ---

    function getActiveViewId() {
        if (!mainDashboardView.classList.contains('hidden')) return 'dashboard';
        if (!cityView.classList.contains('hidden')) return 'city';
        if (!boxesView.classList.contains('hidden')) return 'boxes';
        if (!branchView.classList.contains('hidden')) return 'branch';
        if (comparisonView && !comparisonView.classList.contains('hidden')) return 'comparison';
        if (innovationsMonthView && !innovationsMonthView.classList.contains('hidden')) return 'innovations';
        if (lojaPerfeitaView && !lojaPerfeitaView.classList.contains('hidden')) return 'loja-perfeita';
        if (estrelasView && !estrelasView.classList.contains('hidden')) return 'estrelas';
        if (planningView && !planningView.classList.contains('hidden')) return 'planning';
        if (!expensesView.classList.contains('hidden')) return 'expenses';
        if (commercialHealthView && !commercialHealthView.classList.contains('hidden')) return 'commercial-health';
        return 'dashboard';
    }

    function getFiltersFromActiveView() {
        const view = getActiveViewId();
        const state = {};

        if (view === 'dashboard') {
            state.ano = anoFilter.value;
            state.mes = mesFilter.value;
            state.filiais = selectedFiliais;
            state.cidades = selectedCidades;
            state.supervisores = selectedSupervisores;
            state.vendedores = selectedVendedores;
            state.fornecedores = selectedFornecedores;
            state.tiposvenda = selectedTiposVenda;
            state.redes = selectedRedes;
            state.categorias = selectedCategorias;
        } else if (view === 'city') {
            state.ano = cityAnoFilter.value;
            state.mes = cityMesFilter.value;
            state.filiais = citySelectedFiliais;
            state.cidades = citySelectedCidades;
            state.supervisores = citySelectedSupervisores;
            state.vendedores = citySelectedVendedores;
            state.fornecedores = citySelectedFornecedores;
            state.tiposvenda = citySelectedTiposVenda;
            state.segmentacoes = citySelectedSegmentacoes;
            state.redes = citySelectedRedes;
        } else if (view === 'boxes') {
            state.ano = boxesAnoFilter.value;
            state.mes = boxesMesFilter.value;
            state.filiais = boxesSelectedFiliais;
            state.cidades = boxesSelectedCidades;
            state.supervisores = boxesSelectedSupervisores;
            state.vendedores = boxesSelectedVendedores;
            state.fornecedores = boxesSelectedFornecedores;
            state.produtos = boxesSelectedProducts;
            // state.tiposvenda = ... if added later
        } else if (view === 'branch') {
            state.ano = branchAnoFilter.value;
            state.mes = branchMesFilter.value;
            state.filiais = branchSelectedFiliais;
            state.cidades = branchSelectedCidades;
            state.supervisores = branchSelectedSupervisores;
            state.vendedores = branchSelectedVendedores;
            state.fornecedores = branchSelectedFornecedores;
            state.tiposvenda = branchSelectedTiposVenda;
            state.redes = branchSelectedRedes;
        } else if (view === 'comparison') {
            state.ano = comparisonAnoFilter.value;
            state.mes = comparisonMesFilter.value;
            state.filiais = selectedComparisonFiliais;
            state.cidades = selectedComparisonCities;
            state.supervisores = selectedComparisonSupervisors;
            state.vendedores = selectedComparisonSellers;
            state.fornecedores = selectedComparisonSuppliers;
            state.produtos = selectedComparisonProducts;
            state.tiposvenda = selectedComparisonTiposVenda;
            state.redes = selectedComparisonRedes;
            state.categorias = selectedComparisonCategorias;
        } else if (view === 'innovations') {
            const anoSelect = document.getElementById('innovations-ano-filter');
            const mesSelect = document.getElementById('innovations-mes-filter');
            state.ano = anoSelect ? anoSelect.value : null;
            state.mes = mesSelect ? mesSelect.value : null;
            state.filiais = innovationsSelectedFiliais;
            state.cidades = innovationsSelectedCidades;
            state.supervisores = innovationsSelectedSupervisors;
            state.vendedores = innovationsSelectedVendedores;
            state.tiposvenda = innovationsSelectedTiposVenda;
            state.redes = innovationsSelectedRedes;
            state.categorias = innovationsSelectedCategorias;

        } else if (view === 'estrelas') {
            const anoSelect = document.getElementById('estrelas-ano-filter');
            const mesSelect = document.getElementById('estrelas-mes-filter');
            state.ano = anoSelect ? anoSelect.value : null;
            state.mes = mesSelect ? mesSelect.value : null;
            state.filiais = estrelasSelectedFiliais;
            state.cidades = estrelasSelectedCidades;
            state.supervisores = estrelasSelectedSupervisors;
            state.vendedores = estrelasSelectedVendedores;
            state.fornecedores = estrelasSelectedFornecedores;
            state.tiposvenda = estrelasSelectedTiposVenda;
            state.redes = estrelasSelectedRedes;
            state.categorias = estrelasSelectedCategorias;
        } else if (view === 'loja-perfeita') {
            const anoSelect = document.getElementById('lp-ano-filter');
            const mesSelect = document.getElementById('lp-mes-filter');
            state.ano = anoSelect ? anoSelect.value : null;
            state.mes = mesSelect ? mesSelect.value : null;
            state.cidades = lpSelectedCidades;
            state.supervisores = lpSelectedSupervisors;
            state.vendedores = lpSelectedVendedores;
            state.redes = lpSelectedRedes;
            if (lpSelectedClient) state.codcli = lpSelectedClient;
        }

        const serialize = (key, val) => {
            if (Array.isArray(val)) return val.join(',');
            return val;
        };

        const params = new URLSearchParams();
        for (const [key, val] of Object.entries(state)) {
            if (val && val.length > 0) {
                 params.set(key, serialize(key, val));
            }
        }
        return params;
    }

    function applyFiltersToView(view, params) {
        const getList = (key) => {
            const val = params.get(key);
            return val ? val.split(',') : [];
        };
        const getVal = (key) => params.get(key);

        if (view === 'dashboard') {
            if (getVal('ano')) anoFilter.value = getVal('ano');
            if (getVal('mes')) mesFilter.value = getVal('mes');

            selectedFiliais = getList('filiais');
            selectedCidades = getList('cidades');
            selectedSupervisores = getList('supervisores');
            selectedVendedores = getList('vendedores');
            selectedFornecedores = getList('fornecedores');
            selectedTiposVenda = getList('tiposvenda');
            selectedRedes = getList('redes');
            selectedCategorias = getList('categorias');

        } else if (view === 'city') {
            if (getVal('ano')) cityAnoFilter.value = getVal('ano');
            if (getVal('mes')) cityMesFilter.value = getVal('mes');

            citySelectedFiliais = getList('filiais');
            citySelectedCidades = getList('cidades');
            citySelectedSupervisores = getList('supervisores');
            citySelectedVendedores = getList('vendedores');
            citySelectedFornecedores = getList('fornecedores');
            citySelectedTiposVenda = getList('tiposvenda');
            citySelectedSegmentacoes = getList('segmentacoes');
            citySelectedRedes = getList('redes');

        } else if (view === 'boxes') {
            if (getVal('ano')) boxesAnoFilter.value = getVal('ano');
            if (getVal('mes')) boxesMesFilter.value = getVal('mes');

            boxesSelectedFiliais = getList('filiais');
            boxesSelectedCidades = getList('cidades');
            boxesSelectedSupervisores = getList('supervisores');
            boxesSelectedVendedores = getList('vendedores');
            boxesSelectedFornecedores = getList('fornecedores');
            boxesSelectedProducts = getList('produtos');

        } else if (view === 'branch') {
             if (getVal('ano')) branchAnoFilter.value = getVal('ano');
             if (getVal('mes')) branchMesFilter.value = getVal('mes');

             branchSelectedFiliais = getList('filiais');
             branchSelectedCidades = getList('cidades');
             branchSelectedSupervisores = getList('supervisores');
             branchSelectedVendedores = getList('vendedores');
             branchSelectedFornecedores = getList('fornecedores');
             branchSelectedTiposVenda = getList('tiposvenda');
             branchSelectedRedes = getList('redes');

        } else if (view === 'comparison') {
             if (getVal('ano')) comparisonAnoFilter.value = getVal('ano');
             if (getVal('mes')) comparisonMesFilter.value = getVal('mes');

             const filiais = getList('filiais');
             selectedComparisonFiliais = getList('filiais');

             selectedComparisonCities = getList('cidades');

             selectedComparisonSupervisors = getList('supervisores');
             selectedComparisonSellers = getList('vendedores');
             selectedComparisonSuppliers = getList('fornecedores');
             selectedComparisonProducts = getList('produtos');
             selectedComparisonTiposVenda = getList('tiposvenda');
             selectedComparisonRedes = getList('redes');
             selectedComparisonCategorias = getList('categorias');
        } else if (view === 'innovations') {
            const anoSelect = document.getElementById('innovations-ano-filter');
            const mesSelect = document.getElementById('innovations-mes-filter');
            if (getVal('ano') && anoSelect) anoSelect.value = getVal('ano');
            if (getVal('mes') && mesSelect) mesSelect.value = getVal('mes');
            innovationsSelectedFiliais = getList('filiais');
            innovationsSelectedCidades = getList('cidades');
            innovationsSelectedSupervisors = getList('supervisores');
            innovationsSelectedVendedores = getList('vendedores');
            innovationsSelectedTiposVenda = getList('tiposvenda');
            innovationsSelectedRedes = getList('redes');
            innovationsSelectedCategorias = getList('categorias');

        } else if (view === 'estrelas') {
            const anoSelect = document.getElementById('estrelas-ano-filter');
            const mesSelect = document.getElementById('estrelas-mes-filter');
            if (getVal('ano') && anoSelect) anoSelect.value = getVal('ano');
            if (getVal('mes') && mesSelect) mesSelect.value = getVal('mes');
            estrelasSelectedFiliais = getList('filiais');
            estrelasSelectedCidades = getList('cidades');
            estrelasSelectedSupervisors = getList('supervisores');
            estrelasSelectedVendedores = getList('vendedores');
            estrelasSelectedFornecedores = getList('fornecedores');
            estrelasSelectedTiposVenda = getList('tiposvenda');
            estrelasSelectedRedes = getList('redes');
            estrelasSelectedCategorias = getList('categorias');
        } else if (view === 'loja-perfeita') {
            const anoSelect = document.getElementById('lp-ano-filter');
            const mesSelect = document.getElementById('lp-mes-filter');
            if (getVal('ano') && anoSelect) anoSelect.value = getVal('ano');
            if (getVal('mes') && mesSelect) mesSelect.value = getVal('mes');
            lpSelectedCidades = getList('cidades');
            lpSelectedSupervisors = getList('supervisores');
            lpSelectedVendedores = getList('vendedores');
            lpSelectedRedes = getList('redes');
            if (getVal('codcli')) lpSelectedClient = getVal('codcli');
        }
    }

    async function handleInitialRouting() {
        const params = new URLSearchParams(window.location.search);
        let view = params.get('view');

        // Priority to URL Hash if query param isn't explicitly setting it
        if (!view && window.location.hash) {
            view = window.location.hash.substring(1);
        }

        checkRoleForUI();

        if (view) {
            applyFiltersToView(view, params);
        }

        showScreen('app-layout');
        startRefreshProgress(supabase, {
            invalidateCache: async () => {
                const db = await initDB();
                await db.clear(STORE_NAME);
            }
        });

        // Provide a default if the view wasn't set or is invalid
        const validViews = ['dashboard', 'city', 'boxes', 'branch', 'comparison', 'innovations', 'loja-perfeita', 'estrelas', 'agenda', 'goals', 'commercial-health', 'planning', 'expenses'];
        if (!view || !validViews.includes(view)) {
            view = 'dashboard';
        }

        await renderView(view);
    }

    window.addEventListener('hashchange', () => {
        const view = window.location.hash.substring(1) || 'dashboard';
        renderView(view, { skipHistory: true });
    });

    function navigateWithCtrl(e, targetViewId) {
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            e.stopPropagation();

            const params = getFiltersFromActiveView();
            params.set('view', targetViewId);

            const url = `${window.location.pathname}?${params.toString()}`;
            window.open(url, '_blank');
            return true;
        }
        return false;
    }

    const initDB = () => {
        return idb.openDB(DB_NAME, DB_VERSION, {
            upgrade(db) {
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME);
                }
            },
        });
    };

    const getFromCache = async (key) => {
        try {
            const db = await initDB();
            return await db.get(STORE_NAME, key);
        } catch (e) {
            AppLog.warn('Erro ao ler cache:', e);
            return null;
        }
    };

    const saveToCache = async (key, value) => {
        try {
            const db = await initDB();
            // Wrap data with timestamp for TTL
            const payload = { timestamp: Date.now(), data: value };
            await db.put(STORE_NAME, payload, key);
        } catch (e) {
            AppLog.warn('Erro ao salvar cache:', e);
        }
    };

    // Helper to check if bonification mode is active (Only Type 5 or 11 or both)
    function isBonificationMode(selectedTypes) {
        if (!selectedTypes || selectedTypes.length === 0) return false;
        return selectedTypes.every(t => t === '5' || t === '11');
    }

    // Helper to generate canonical cache keys (sorted arrays)
    function generateCacheKey(prefix, filters) {
        // Ignore dashboard totals cached before monthly chunks were matched by month.
        const revisions = { dashboard_data: 6, dashboard_filters: 4, frequency_data: 5, mix_data: 4, boxes_dashboard_data: 6, branch_data: 2, city_view_data: 2, comparison_view_data: 2 };
        if (revisions[prefix]) prefix = `${prefix}_v${revisions[prefix]}`;
        const sortedFilters = {};
        Object.keys(filters).sort().forEach(k => {
            let val = filters[k];
            if (Array.isArray(val)) {
                // Clone and sort array to ensure ['A', 'B'] == ['B', 'A']
                val = [...val].sort();
            }
            sortedFilters[k] = val;
        });
        return `${prefix}_${JSON.stringify(sortedFilters)}`;
    }

    let checkProfileLock = false;
    let isAppReady = false;
    let isRecoveringPassword = false;

    // --- Visibility & Reconnection Logic ---
    document.addEventListener('visibilitychange', async () => {
        if (document.visibilityState === 'visible') {
            const { data } = await supabase.auth.getSession();
            if (data && data.session) {
                if (!isAppReady) {
                     checkProfileStatus(data.session.user);
                }
            } else {
                if (isAppReady) {
                     window.location.reload();
                }
            }
        }
    });

    async function checkSession() {
        showScreen('tela-loading');

        supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'PASSWORD_RECOVERY') {
                isRecoveringPassword = true;
                showScreen('login-view');
                switchAuthView(loginFormReset);
                return;
            }
            if (event === 'SIGNED_OUT') {
                expensesPanel.deactivate();
                navExpensesBtn.classList.add('hidden');
                planningPanel.deactivate();
                commercialHealthPanel.deactivate();
                isRecoveringPassword = false;
                isAppReady = false;
                showScreen('login-view');
                return;
            }

            if (isRecoveringPassword) return;
            if (session) {
                if (isAppReady) return;

                if (!checkProfileLock) {
                    setTimeout(() => { void checkProfileStatus(session.user); }, 0);
                }
            } else {
                showScreen('login-view');
            }
        });
    }

    function updateProfileMenu(name, role) {
        if (profileDropdownName) profileDropdownName.textContent = name || 'Usuário';
        if (profileDropdownRole) profileDropdownRole.textContent = role || 'Sem Função';
        const isAdmin = String(role || '').trim().toLowerCase() === 'adm';
        profileCommercialContactsBtn?.classList.toggle('hidden', !isAdmin);
        window.dispatchEvent(new CustomEvent('commercial-contacts-role-ready', { detail: { isAdmin } }));
    }

    async function checkProfileStatus(user) {
        if (isRecoveringPassword) return;
        if (isAppReady) return;

        const cacheKey = `user_auth_cache_${user.id}`;
        const cachedAuth = localStorage.getItem(cacheKey);

        if (cachedAuth) {
            try {
                const { status, role, name } = JSON.parse(cachedAuth);
                if (status === 'aprovado') {
                    window.userRole = role;
                    navExpensesBtn.classList.toggle('hidden', role !== 'adm');
                    updateProfileMenu(name, role);
                    isAppReady = true;
                    handleInitialRouting();
                    return;
                }

            } catch (e) {
                localStorage.removeItem(cacheKey);
            }
        }

        checkProfileLock = true;
        
        try {
            const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Tempo limite de conexão excedido. Verifique sua internet.')), 10000));
            const profileQuery = supabase.from('profiles').select('status, role, name').eq('id', user.id).single();

            const { data: profile, error } = await Promise.race([profileQuery, timeout]);

            if (error) {
                if (error.code === 'PGRST116') {
                    // Profile doesn't exist, create it
                    const { error: insertError } = await supabase
                        .from('profiles')
                        .insert([{ id: user.id, email: user.email, status: 'pendente' }]);

                    if (insertError) throw insertError;
                } else {
                    throw error;
                }
            }

            const status = profile?.status || 'pendente';
            window.userRole = profile?.role;
            navExpensesBtn.classList.toggle('hidden', window.userRole !== 'adm');
            updateProfileMenu(profile?.name, profile?.role);

            if (status === 'aprovado') {
                localStorage.setItem(cacheKey, JSON.stringify({ status: 'aprovado', role: profile?.role, name: profile?.name }));
                const currentScreen = document.getElementById('app-layout');
                if (currentScreen.classList.contains('hidden')) {
                    isAppReady = true;
                    handleInitialRouting();
                } else {
                    isAppReady = true;
                }
            } else {
                showScreen('tela-pendente');
                if (status === 'bloqueado') {
                        updateEl('status-text-pendente', "Acesso Bloqueado");
                }
                startStatusListener(user.id);
            }
        } catch (err) {
            checkProfileLock = false;
            if (!isAppReady) {
                if (err.message !== 'Tempo limite de conexão excedido. Verifique sua internet.') {
                    window.showToast('error', "Erro de conexão: " + (err.message || 'Erro desconhecido'));
                    showScreen('login-view');
                }
            }
        } finally {
            checkProfileLock = false;
        }
    }

    let statusListener = null;
    function startStatusListener(userId) {
        if (statusListener) return;

        statusListener = supabase
            .channel(`public:profiles:id=eq.${userId}`)
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: 'profiles',
                filter: `id=eq.${userId}`
            }, (payload) => {
                if (payload.new && payload.new.status === 'aprovado') {
                    supabase.removeChannel(statusListener);
                    statusListener = null;
                    handleInitialRouting();
                }
            })
            .subscribe();
    }

    if (googleLoginBtn) {
        googleLoginBtn.addEventListener('click', async () => {
            loginError.classList.add('hidden');
            const { data, error } = await supabase.auth.signInWithOAuth({
                provider: 'google',
                options: { redirectTo: window.location.origin + window.location.pathname }
            });
            if (error) {
                loginError.textContent = 'Erro ao iniciar login: ' + error.message;
                loginError.classList.remove('hidden');
            }
        });
    }

    // Helper function to handle password visibility toggle
    // Extracted to reduce duplication and improve readability of the UI event logic.
    function setupPasswordToggle(btn, input, icon) {
        if (!btn || !input) return;
        btn.addEventListener('click', () => {
            const type = input.getAttribute('type') === 'password' ? 'text' : 'password';
            input.setAttribute('type', type);

            if (type === 'text') {
                btn.setAttribute('aria-label', 'Ocultar senha');
                btn.setAttribute('title', 'Ocultar senha');
                btn.setAttribute('aria-pressed', 'true');
            } else {
                btn.setAttribute('aria-label', 'Mostrar senha');
                btn.setAttribute('title', 'Mostrar senha');
                btn.setAttribute('aria-pressed', 'false');
            }

            if (icon) {
                if (type === 'text') {
                    updateSvgPaths(icon, ["M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"]);
                } else {
                    updateSvgPaths(icon, [
                        "M15 12a3 3 0 11-6 0 3 3 0 016 0z",
                        "M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                    ]);
                }
            }
        });
    }

    setupPasswordToggle(btnTogglePasswordSignin, inputPasswordSignin, eyeIcon);
    setupPasswordToggle(btnTogglePasswordSignup, inputPasswordSignup, eyeIconSignup);

    if (formSignin) {
        formSignin.addEventListener('submit', async (e) => {
            e.preventDefault();
            const email = document.getElementById('email').value;
            const password = document.getElementById('password').value;
            const rememberMe = document.getElementById('remember-me');

            if (rememberMe && rememberMe.checked) {
                localStorage.setItem('prime_saved_email', email);
            } else {
                localStorage.removeItem('prime_saved_email');
            }

            const btn = formSignin.querySelector('button[type="submit"]');
            const btnText = btn.querySelector('.btn-text');
            const svgLoader = btn.querySelector('.loader') || document.createElement('svg');
            const oldText = btnText ? setElementLoading(btnText, btn, 'Entrando...', 'text-white') : setElementLoading(btn, btn, 'Entrando...', 'text-white');

            const { data, error } = await supabase.auth.signInWithPassword({
                email,
                password
            });

            if (error) {
                btnText ? restoreElementState(btnText, btn, oldText) : restoreElementState(btn, btn, oldText);
                loginError.textContent = 'Erro ao iniciar login: ' + error.message;
                loginError.classList.remove('hidden');
            }
        });
    }

    if (formSignup) {
        formSignup.addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = document.getElementById('signup-name').value;
            const email = document.getElementById('signup-email').value;
            const phone = document.getElementById('signup-phone').value;
            const password = document.getElementById('signup-password').value;

            if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
                window.showToast('error', 'A senha deve ter no mínimo 8 caracteres, uma letra maiúscula, uma minúscula e um caractere especial.');
                return;
            }

            const btn = formSignup.querySelector('button[type=\"submit\"]');
            const btnText = btn.querySelector('.btn-text');
            const oldText = btnText ? setElementLoading(btnText, btn, 'Cadastrando...', 'text-white') : setElementLoading(btn, btn, 'Cadastrando...', 'text-white');

            const { data, error } = await supabase.auth.signUp({
                email,
                password,
                options: {
                    data: {
                        full_name: name,
                        phone: phone,
                    },
                    emailRedirectTo: window.location.origin + window.location.pathname
                }
            });

            if (error) {
                window.showToast('error', 'Erro ao realizar cadastro: ' + error.message);
                btnText ? restoreElementState(btnText, btn, oldText) : restoreElementState(btn, btn, oldText);
                return;
            }

            if (data && data.user) {
                window.showToast('success', 'Cadastro realizado! Sua conta aguarda aprovação manual.');
                setTimeout(() => window.location.reload(), 2000);
            }
        });
    }

    if (formForgot) {
        formForgot.addEventListener('submit', async (e) => {
            e.preventDefault();
            const email = document.getElementById('forgot-email').value.trim();

            const btn = formForgot.querySelector('button[type=\"submit\"]');
            const btnText = btn.querySelector('.btn-text');
            const oldText = btnText ? setElementLoading(btnText, btn, 'Enviando...', 'text-white') : setElementLoading(btn, btn, 'Enviando...', 'text-white');

            try {
                // Supabase handles account lookup while signed out without exposing profiles.
                const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
                    redirectTo: window.location.origin + window.location.pathname,
                });

                if (error) {
                    window.showToast('error', 'Erro ao enviar e-mail: ' + error.message);
                } else {
                    window.showToast('success', 'Se este e-mail estiver cadastrado, você receberá um link para redefinir sua senha.');
                    switchAuthView(loginFormSignin);
                }
            } catch (err) {
                window.showToast('error', 'Ocorreu um erro ao processar sua solicitação.');
            } finally {
                btnText ? restoreElementState(btnText, btn, oldText) : restoreElementState(btn, btn, oldText);
            }
        });
    }

    // Password updates require the session established by the recovery email link.
    const formReset = document.getElementById('resetForm');
    if (formReset) {
        formReset.addEventListener('submit', async (e) => {
            e.preventDefault();
            const password = document.getElementById('reset-password').value;
            const confirmation = document.getElementById('reset-password-confirm').value;
            if (password !== confirmation) {
                window.showToast('error', 'As senhas não coincidem.');
                return;
            }
            if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
                window.showToast('error', 'A senha deve ter no mínimo 8 caracteres, uma letra maiúscula, uma minúscula e um caractere especial.');
                return;
            }
            const btn = formReset.querySelector('button[type="submit"]');
            const oldText = setElementLoading(btn, btn, 'Salvando...', 'text-white');
            try {
                const { error } = await supabase.auth.updateUser({ password });
                if (error) {
                    window.showToast('error', 'Não foi possível alterar a senha: ' + error.message);
                    return;
                }
                formReset.reset();
                isRecoveringPassword = false;
                isAppReady = false;
                window.showToast('success', 'Senha atualizada com sucesso!');
                const { data: { session } } = await supabase.auth.getSession();
                if (session) {
                    await checkProfileStatus(session.user);
                } else {
                    showScreen('login-view');
                }
            } catch (err) {
                window.showToast('error', 'Ocorreu um erro ao atualizar a senha. Tente novamente.');
            } finally {
                restoreElementState(btn, btn, oldText);
            }
        });
    }

    const handleLogout = async () => {
        if(statusListener) {
            supabase.removeChannel(statusListener);
            statusListener = null;
        }
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id) {
            localStorage.removeItem(`user_auth_cache_${session.user.id}`);
        }
        await supabase.auth.signOut();
    };

    logoutBtn.addEventListener('click', handleLogout);
    if(logoutBtnPendente) logoutBtnPendente.addEventListener('click', handleLogout);

    checkSession();

// --- JBP Logic Variables ---
let jbpSelectedAno = new Date().getFullYear().toString();
let jbpSelectedMes = "todos";
let jbpSelectedFiliais = [];
let jbpSelectedCidades = [];
let jbpSelectedFornecedores = [];
let jbpSelectedRedes = [];
let jbpSelectedCategorias = [];
let jbpSelectedProdutos = [];
let jbpSelectedInovacoes = [];

const jbpAnoFilter = document.getElementById('jbp-ano-filter');
const jbpMesFilter = document.getElementById('jbp-mes-filter');
const jbpMiniChart1Container = document.getElementById('jbp-mini-chart-1-container');
const jbpMiniChart2Container = document.getElementById('jbp-mini-chart-2-container');
const jbpMini1Mes = document.getElementById('jbp-mini-1-mes');
const jbpMini2Mes = document.getElementById('jbp-mini-2-mes');
const jbpMiniChart1Select = document.getElementById('jbp-mini-chart-1-select');
const jbpMiniChart2Select = document.getElementById('jbp-mini-chart-2-select');
const jbpCustomTooltip = document.getElementById('jbp-custom-tooltip');

const jbpFilialFilterBtn = document.getElementById('jbp-filial-filter-btn');
const jbpFilialFilterDropdown = document.getElementById('jbp-filial-filter-dropdown');
const jbpCidadeFilterBtn = document.getElementById('jbp-cidade-filter-btn');
const jbpCidadeFilterDropdown = document.getElementById('jbp-cidade-filter-dropdown');
const jbpFornecedorFilterBtn = document.getElementById('jbp-fornecedor-filter-btn');
const jbpFornecedorFilterDropdown = document.getElementById('jbp-fornecedor-filter-dropdown');
const jbpCategoriaFilterBtn = document.getElementById('jbp-categoria-filter-btn');
const jbpCategoriaFilterDropdown = document.getElementById('jbp-categoria-filter-dropdown');
const jbpProdutoFilterBtn = document.getElementById('jbp-produto-filter-btn');
const jbpProdutoFilterDropdown = document.getElementById('jbp-produto-filter-dropdown');
const jbpProdutoFilterList = document.getElementById('jbp-produto-filter-list');
const jbpProdutoFilterSearch = document.getElementById('jbp-produto-search');
const jbpInovacoesFilterBtn = document.getElementById('jbp-inovacoes-filter-btn');
const jbpInovacoesFilterDropdown = document.getElementById('jbp-inovacoes-filter-dropdown');
const jbpRedeFilterBtn = document.getElementById('jbp-rede-filter-btn');
const jbpRedeFilterDropdown = document.getElementById('jbp-rede-filter-dropdown');

const jbpClienteSearch = document.getElementById('jbp-cliente-search');
const jbpClienteSearchResults = document.getElementById('jbp-cliente-search-results');
const jbpSelectedClientsContainer = document.getElementById('jbp-selected-clients-container');
const jbpAddBtn = document.getElementById('jbp-add-btn');
const jbpClearFiltersBtn = document.getElementById('jbp-clear-filters-btn');

const jbpEmptyState = document.getElementById('jbp-empty-state');
const jbpContentArea = document.getElementById('jbp-content-area');
const jbpChartIndicatorSelect = document.getElementById('jbp-chart-indicator-select');
const jbpChartTitleIndicator = document.getElementById('jbp-chart-title-indicator');
const jbpTableBody = document.getElementById('jbp-table-body');
const jbpClearPanelBtn = document.getElementById('jbp-clear-panel-btn');

let jbpMainChartInstance = null;
let jbpSideChartInstance = null;
let jbpPanelEntities = [];

let jbpPanelData = [];
let jbpTrendInfo = { allowed: false, factor: 1, month_index: 11 };
    
        // -------------------------------------------------------------
        // INOVAÇÕES MODAL LOGIC
        // -------------------------------------------------------------
        const jbpInovacoesModal = document.getElementById('jbp-inovacoes-modal');
        const jbpInovacoesCloseBtn = document.getElementById('jbp-inovacoes-modal-close');
        const jbpInovacoesLoading = document.getElementById('jbp-inovacoes-loading');
        const jbpInovacoesContent = document.getElementById('jbp-inovacoes-content');
        const jbpInovacoesSubtitle = document.getElementById('jbp-inovacoes-modal-subtitle');

        if (jbpInovacoesCloseBtn) {
            jbpInovacoesCloseBtn.addEventListener('click', () => {
                if (jbpInovacoesModal) {
                    jbpInovacoesModal.classList.remove('opacity-100');
                    jbpInovacoesModal.classList.add('opacity-0');
                    const modalInner = jbpInovacoesModal.querySelector('.transform');
                    if (modalInner) {
                        modalInner.classList.remove('scale-100');
                        modalInner.classList.add('scale-95');
                    }
                    setTimeout(() => {
                        jbpInovacoesModal.classList.add('hidden');
                    }, 300);
                }
            });
        }

        window.openInovacoesModal = async function(event, ano, mes, entityId, entityType) {
            event.preventDefault();
            
            if (!jbpInovacoesModal) return;
            
            // Show modal
            jbpInovacoesModal.classList.remove('hidden');
            // Small delay to allow display:block to apply before animating opacity
            setTimeout(() => {
                jbpInovacoesModal.classList.remove('opacity-0');
                jbpInovacoesModal.classList.add('opacity-100');
                const modalInner = jbpInovacoesModal.querySelector('.transform');
                if (modalInner) {
                    modalInner.classList.remove('scale-95');
                    modalInner.classList.add('scale-100');
                }
            }, 10);

            const monthNames = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
            jbpInovacoesSubtitle.textContent = `Mês: ${monthNames[mes - 1]} / ${ano}`;
            
            jbpInovacoesContent.innerHTML = '';
            jbpInovacoesLoading.classList.remove('hidden');
            jbpInovacoesContent.classList.add('hidden');

            try {
                // Determine parameters for query
                const p_codcli = entityType === 'cliente' ? entityId : null;
                const p_rede = entityType === 'rede' ? entityId : null;
                
                // Fetch details from the database. 
                // We'll query raw data_summary looking for inovações sales for this entity in this month.
                
                const { data, error } = await supabase.rpc("get_jbp_inovacoes_details", {
                    p_ano: ano,
                    p_mes: mes,
                    p_codcli: p_codcli,
                    p_rede: p_rede
                });

                if (error) throw error;
                
                jbpInovacoesLoading.classList.add('hidden');
                jbpInovacoesContent.classList.remove('hidden');

                if (!data || data.length === 0) {
                    jbpInovacoesContent.innerHTML = `<p class="text-slate-400 text-center py-8">Nenhuma inovação encontrada para este período.</p>`;
                    return;
                }

                // Group by Category and then Unique Products
                const grouped = {};
                data.forEach(row => {
                    const cat = row.inovacao_categoria.trim().toUpperCase();
                    if (!grouped[cat]) grouped[cat] = new Set();
                    grouped[cat].add(`${row.cod_prod} - ${row.nome_prod}`);
                });

                let html = '';
                const categories = Object.keys(grouped).sort();
                
                categories.forEach(cat => {
                    html += `
                        <div class="bg-slate-800 rounded-lg p-5 border border-slate-700 shadow-sm">
                            <h4 class="text-sm font-bold text-blue-400 uppercase tracking-wider mb-3 flex items-center gap-2">
                                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"></path></svg>
                                ${escapeHtml(cat)}
                            </h4>
                            <ul class="space-y-2 mt-2">
                    `;
                    
                    const products = Array.from(grouped[cat]).sort();
                    products.forEach(prod => {
                        html += `
                                <li class="text-slate-300 text-sm flex items-start gap-2 ml-2">
                                    <span class="text-slate-500 mt-1">•</span>
                                    <span>${escapeHtml(prod)}</span>
                                </li>
                        `;
                    });
                    
                    html += `
                            </ul>
                        </div>
                    `;
                });

                jbpInovacoesContent.innerHTML = html;

            } catch (err) {
                AppLog.error("Error fetching inovacoes details:", err);
                jbpInovacoesLoading.classList.add('hidden');
                jbpInovacoesContent.classList.remove('hidden');
                jbpInovacoesContent.innerHTML = `<p class="text-red-400 text-center py-8">Erro ao carregar detalhes.</p>`;
            }
        };

        // --- Navigation Logic (Updated for Top Nav) ---

    // Helper to check if a clicked link is already active
    // Navigation Logic

    function setActiveNavLink(link) {
        if (!link) return;
        document.querySelectorAll('.nav-link').forEach(l => {
            l.classList.remove('active');
            l.removeAttribute('aria-current');
        });
        link.classList.add('active');
        if (link.classList.contains('side-nav-item')) link.setAttribute('aria-current', 'page');
    }

    const resetViews = () => {
        expensesPanel.deactivate();
        expensesView.classList.add('hidden');
        commercialHealthPanel.deactivate();
        planningPanel.deactivate();
        if (planningView) planningView.classList.add('hidden');
        commercialContactsView?.classList.add('hidden');
        dashboardContainer.classList.remove('hidden');
        uploaderModal.classList.add('hidden');
        mainDashboardView.classList.add('hidden');
        cityView.classList.add('hidden');
        boxesView.classList.add('hidden');
        branchView.classList.add('hidden');
        comparisonView.classList.add('hidden');
        if (innovationsMonthView) innovationsMonthView.classList.add('hidden');
        if (lojaPerfeitaView) lojaPerfeitaView.classList.add('hidden');
        if (commercialHealthView) commercialHealthView.classList.add('hidden');
        if (estrelasView) estrelasView.classList.add('hidden');
        if (agendaView) agendaView.classList.add('hidden');
        if (jbpView) jbpView.classList.add('hidden');
        const goalsView = document.getElementById("goals-view");
        if (goalsView) goalsView.classList.add("hidden");
    };

    async function renderView(view, options = {}) {
        if (view === 'expenses' && window.userRole !== 'adm') view = 'dashboard';
        if (view === 'commercial-contacts' && String(window.userRole || '').trim().toLowerCase() !== 'adm') view = 'dashboard';
        // Push to history if not navigating back
        if (!options.skipHistory && currentActiveView && currentActiveView !== view) {
            viewHistory.push(currentActiveView);
        }
        currentActiveView = view;

        const changedPanel = lastNavigationView !== view;
        lastNavigationView = view;
        if (changedPanel) {
            // Remove the prior panel's curtain, including any unfinished reveal.
            document.getElementById('dashboard-loading-overlay')?.remove();
        }

        // Sync Hash to ensure navigation consistency
        try {
            if (window.location.hash !== '#' + view) {
                history.pushState(null, null, '#' + view);
            }
        } catch (e) {
            AppLog.warn("App [Navigation]: History pushState failed", e);
        }

        resetViews();

        navigationLoadingTarget = changedPanel ? panelLoadingTargets[view] ?? null : null;
        try {
        switch (view) {
            case 'commercial-contacts':
                commercialContactsView?.classList.remove('hidden');
                window.initCommercialContacts?.();
                break;
            case 'dashboard':
                mainDashboardView.classList.remove('hidden');
                setActiveNavLink(navDashboardBtn);
                if (!isMainDashboardInitialized) {
                    initDashboard();
                } else if (changedPanel) {
                    window.showDashboardLoading();
                    window.hideDashboardLoading();
                }
                break;
            case 'planning':
                if (planningView && navPlanningBtn) {
                    planningView.classList.remove('hidden');
                    setActiveNavLink(navPlanningBtn);
                    planningPanel.activate();
                }
                break;
            case 'expenses':
                expensesView.classList.remove('hidden');
                setActiveNavLink(navExpensesBtn);
                void expensesPanel.activate();
                break;
            case 'commercial-health':
                if (commercialHealthView && navCommercialHealthBtn) {
                    commercialHealthView.classList.remove('hidden');
                    setActiveNavLink(navCommercialHealthBtn);
                    commercialHealthPanel.activate();
                }
                break;
            case 'city':
                cityView.classList.remove('hidden');
                setActiveNavLink(navCityAnalysisBtn);
                loadCityView();
                break;
            case 'boxes':
                if (boxesView && navBoxesBtn) {
                    boxesView.classList.remove('hidden');
                    setActiveNavLink(navBoxesBtn);
                    loadBoxesView();
                }
                break;
            case 'comparison':
                if (comparisonView && navComparativoBtn) {
                    comparisonView.classList.remove('hidden');
                    window.showDashboardLoading("comparison-view");
                    setActiveNavLink(navComparativoBtn);
                    loadComparisonView();
                }
                break;
            case 'innovations':
                if (innovationsMonthView && navInnovationsBtn) {
                    innovationsMonthView.classList.remove('hidden');
                    window.showDashboardLoading('innovations-month-view');
                    setActiveNavLink(navInnovationsBtn);
                    renderInnovationsMonthView();
                }
                break;
                        case 'estrelas':
                if (estrelasView && navEstrelasBtn) {
                    estrelasView.classList.remove('hidden');
                    window.showDashboardLoading('estrelas-view');
                    setActiveNavLink(navEstrelasBtn);
                    renderEstrelasView();
                }
                break;
            case "goals":
                const goalsView = document.getElementById("goals-view");
                const navGoalsBtn = document.getElementById("nav-goals-btn");
                if (goalsView && navGoalsBtn) {
                    goalsView.classList.remove("hidden");
                    setActiveNavLink(navGoalsBtn);
                    checkDataVersion().then(() => renderGoalsView());
                }
                break;
            case 'agenda':
                if (agendaView && navAgendaBtn) {
                    agendaView.classList.remove('hidden');
                    window.showDashboardLoading('agenda-view');
                    setActiveNavLink(navAgendaBtn);
                    renderAgendaView();
                }
                break;
            case 'loja-perfeita':
                if (lojaPerfeitaView && navLojaPerfeitaBtn) {
                    lojaPerfeitaView.classList.remove('hidden');
                    window.showDashboardLoading('loja-perfeita-view');
                    setActiveNavLink(navLojaPerfeitaBtn);
                    renderLojaPerfeitaView();
                }
                break;
            case 'branch':
                if (branchView && navBranchBtn) {
                    branchView.classList.remove('hidden');
                    setActiveNavLink(navBranchBtn);
                    loadBranchView();
                }
                break;
            case 'jbp':
                if (jbpView && navJbpBtn) {
                    jbpView.classList.remove('hidden');
                    window.showDashboardLoading('jbp-view');
                    setActiveNavLink(navJbpBtn);
                    loadJbpView();
                }
                break;
            default:
                mainDashboardView.classList.remove('hidden');
                setActiveNavLink(navDashboardBtn);
                if (!isMainDashboardInitialized) {
                    initDashboard();
                }
                break;
        }
        } finally {
            // Scope lasts only through the synchronous navigation dispatch.
            // Async re-assertions and filter callbacks cannot reopen the curtain.
            navigationLoadingTarget = null;
        }
    }

    navDashboardBtn.addEventListener('click', (e) => {

        if (navigateWithCtrl(e, 'dashboard')) return;
        renderView('dashboard');
    });

    if (navPlanningBtn) navPlanningBtn.addEventListener('click', (e) => {
        if (navigateWithCtrl(e, 'planning')) return;
        renderView('planning');
    });

    if (navCommercialHealthBtn) {
        navCommercialHealthBtn.addEventListener('click', (e) => {
            if (navigateWithCtrl(e, 'commercial-health')) return;
            renderView('commercial-health');
        });
    }

    navCityAnalysisBtn.addEventListener('click', (e) => {

        if (navigateWithCtrl(e, 'city')) return;
        renderView('city');
    });

    if (navBoxesBtn) {
        navBoxesBtn.addEventListener('click', (e) => {

            if (navigateWithCtrl(e, 'boxes')) return;
            renderView('boxes');
        });
    }

    if (navComparativoBtn) {
        navComparativoBtn.addEventListener('click', (e) => {

            if (navigateWithCtrl(e, 'comparison')) return;
            renderView('comparison');
        });
    }

    if (navBranchBtn) {
        navBranchBtn.addEventListener('click', (e) => {

            if (navigateWithCtrl(e, 'branch')) return;
            renderView('branch');
        });
    }

    if (navInnovationsBtn) {
        navInnovationsBtn.addEventListener('click', (e) => {

            if (navigateWithCtrl(e, 'innovations')) return;
            renderView('innovations');
        });
    }

    navExpensesBtn.addEventListener('click', (event) => {
        if (navigateWithCtrl(event, 'expenses')) return;
        void renderView('expenses');
    });

    if (navEstrelasBtn) {
        navEstrelasBtn.addEventListener('click', (e) => {

            if (navigateWithCtrl(e, 'estrelas')) return;
            renderView('estrelas');
        });
    }

    if (navAgendaBtn) {
    if (navGoalsBtn) {
        navGoalsBtn.addEventListener('click', (e) => {
            e.preventDefault();
            renderView('goals');
        });
    }

        navAgendaBtn.addEventListener('click', (e) => {

            if (navigateWithCtrl(e, 'agenda')) return;
            renderView('agenda');
        });
    }

    if (navLojaPerfeitaBtn) {
        navLojaPerfeitaBtn.addEventListener('click', (e) => {

            if (navigateWithCtrl(e, 'loja-perfeita')) return;
            renderView('loja-perfeita');
        });
    }

    if (navJbpBtn) {
        navJbpBtn.addEventListener('click', (e) => {
            if (navigateWithCtrl(e, 'jbp')) return;
            renderView('jbp');
        });
    }

    if (navUploaderBtn) {
        navUploaderBtn.addEventListener('click', () => {
            if (window.userRole !== 'adm') {
                window.showToast('error', 'Acesso negado: Apenas administradores podem acessar o uploader.');
                return;
            }
            uploaderModal.classList.remove('hidden');
            checkMissingBranches();
        });
    }

    closeUploaderBtn.addEventListener('click', () => {
        uploaderModal.classList.add('hidden');
    });

    // Role Check for Uploader Visibility
    function checkRoleForUI() {
        if (window.userRole === 'adm') {
            if(navUploaderBtn) navUploaderBtn.classList.remove('hidden');
            if(navUploaderBtn) navUploaderBtn.classList.add('flex');
        } else {
            if(navUploaderBtn) navUploaderBtn.classList.add('hidden');
            if(navUploaderBtn) navUploaderBtn.classList.remove('flex');
        }
    }


    // --- Dashboard Internal Navigation ---
    if (chartToggleBtn) {
        chartToggleBtn.addEventListener('click', () => {
            currentChartMode = {faturamento:'peso', peso:'positivacao', positivacao:'faturamento'}[currentChartMode];
            if (lastDashboardData) {
                renderDashboard(lastDashboardData);
            }
        });
    }

    clearFiltersBtn.addEventListener('click', async () => {
        // Reset Single Selects
        anoFilter.value = 'todos';
        anoFilter.dispatchEvent(new Event('change', { bubbles: true }));
        mesFilter.value = '';
        mesFilter.dispatchEvent(new Event('change', { bubbles: true }));

        // Update custom dropdown visual text
        if (anoFilter.nextElementSibling && anoFilter.nextElementSibling.tagName === 'BUTTON') {
            const span = anoFilter.nextElementSibling.querySelector('span');
            if (span) span.textContent = 'Todos';
        }
        if (mesFilter.nextElementSibling && mesFilter.nextElementSibling.tagName === 'BUTTON') {
            const span = mesFilter.nextElementSibling.querySelector('span');
            if (span) span.textContent = 'Todos';
        }

        // Reset Multi Select Arrays
        selectedFiliais = [];
        selectedCidades = [];
        selectedSupervisores = [];
        selectedVendedores = [];
        selectedFornecedores = [];
        selectedTiposVenda = [];
        selectedRedes = [];
        selectedCategorias = [];

        // Note: loadFilters will re-render the dropdowns with checked status based on these empty arrays,
        // effectively clearing the checkboxes visually.
        
        await loadFilters(getCurrentFilters());
        loadMainDashboardData();
    });

    // --- Calendar Modal Logic ---
    function openCalendar() {
        calendarModal.classList.remove('hidden');
        renderCalendar();
    }

    function closeCalendar() {
        calendarModal.classList.add('hidden');
    }

    if(calendarBtn) calendarBtn.addEventListener('click', openCalendar);
    if(comparisonHolidayPickerBtn) comparisonHolidayPickerBtn.addEventListener('click', openCalendar);
    if(closeCalendarModalBtn) closeCalendarModalBtn.addEventListener('click', closeCalendar);
    if(calendarModalBackdrop) calendarModalBackdrop.addEventListener('click', closeCalendar);


    // --- Uploader Logic ---
    let files = {};
    const uploaderNeedsRoute = () => Boolean(files.salesCurrMonthFile || files.clientsFile);
    const uploaderHasFile = () => Object.values(files).some(file => file instanceof File);
    const checkFiles = () => {
        const missingRoute = uploaderNeedsRoute() && !files.routeFile;
        generateBtn.disabled = !uploaderHasFile() || missingRoute;
        generateBtn.title = missingRoute
            ? 'Selecione também o arquivo obrigatório Roteirização'
            : generateBtn.disabled ? 'Selecione um arquivo para habilitar o upload' : 'Iniciar upload dos arquivos selecionados';
    };

    const toggleOptionalFilesBtn = document.getElementById('toggle-optional-files-btn');
    const optionalFilesContainer = document.getElementById('optional-files-container');
    const optionalFilesIcon = document.getElementById('optional-files-icon');

    if (toggleOptionalFilesBtn) {
        toggleOptionalFilesBtn.addEventListener('click', () => {
            const isHidden = optionalFilesContainer.classList.contains('hidden');
            if (isHidden) {
                optionalFilesContainer.classList.remove('hidden');
                optionalFilesIcon.classList.add('rotate-90');
                toggleOptionalFilesBtn.setAttribute('aria-expanded', 'true');
            } else {
                optionalFilesContainer.classList.add('hidden');
                optionalFilesIcon.classList.remove('rotate-90');
                toggleOptionalFilesBtn.setAttribute('aria-expanded', 'false');
            }

        });
    }

    const innovationsFileInput = document.getElementById('innovations-file-input');
    const notaInvolvesMultipleInput = document.getElementById('nota-involves-multiple-input');
    const metaEstrelasInput = document.getElementById('meta-estrelas-input');
    const metaEstrelasPeriodo = document.getElementById('meta-estrelas-periodo');
    const metaEstrelasMes = document.getElementById('meta-estrelas-mes');
    const metaEstrelasAno = document.getElementById('meta-estrelas-ano');

    if(salesPrevYearInput) salesPrevYearInput.addEventListener('change', (e) => { files.salesPrevYearFile = e.target.files[0]; checkFiles(); });
    if(salesCurrYearInput) salesCurrYearInput.addEventListener('change', (e) => { files.salesCurrYearFile = e.target.files[0]; checkFiles(); });
    if(salesCurrMonthInput) salesCurrMonthInput.addEventListener('change', (e) => { files.salesCurrMonthFile = e.target.files[0]; checkFiles(); });
    if(clientsFileInput) clientsFileInput.addEventListener('change', (e) => { files.clientsFile = e.target.files[0]; checkFiles(); });
    routeFileInput?.addEventListener('change', (e) => { files.routeFile = e.target.files[0]; checkFiles(); });
    if(productsFileInput) productsFileInput.addEventListener('change', (e) => { files.productsFile = e.target.files[0]; checkFiles(); });
    if(innovationsFileInput) innovationsFileInput.addEventListener('change', (e) => { files.innovationsFile = e.target.files[0]; checkFiles(); });
    
    if(notaInvolvesMultipleInput) notaInvolvesMultipleInput.addEventListener('change', (e) => {
        files.notaInvolvesFile1 = e.target.files.length > 0 ? e.target.files[0] : null;
        files.notaInvolvesFile2 = e.target.files.length > 1 ? e.target.files[1] : null;
        checkFiles();
    });

    if (metaEstrelasInput) {
        metaEstrelasInput.addEventListener('change', (e) => {
            files.metaEstrelasFile = e.target.files[0];
            if (e.target.files[0]) {
                metaEstrelasPeriodo.classList.remove('hidden');
                files.metaEstrelasMes = metaEstrelasMes.value;
                files.metaEstrelasAno = metaEstrelasAno.value;
            } else {
                metaEstrelasPeriodo.classList.add('hidden');
                delete files.metaEstrelasMes;
                delete files.metaEstrelasAno;
            }
            checkFiles();
        });
    }
    if (metaEstrelasMes) metaEstrelasMes.addEventListener('change', (e) => { files.metaEstrelasMes = e.target.value; });
    if (metaEstrelasAno) metaEstrelasAno.addEventListener('change', (e) => { files.metaEstrelasAno = e.target.value; });

    // --- Config City Branches Logic ---
    async function fetchCityBranchMap() {
        const { data, error } = await supabase.from('config_city_branches').select('cidade, filial');
        if (error) {
            AppLog.error("Erro ao buscar mapa de cidades:", error);
            return {};
        }
        const map = {};
        data.forEach(item => {
            if (item.cidade) map[item.cidade.toUpperCase()] = item.filial;
        });
        return map;
    }

    async function checkMissingBranches() {
        const { data, error } = await supabase
            .from('config_city_branches')
            .select('cidade')
            .or('filial.is.null,filial.eq.""');
        
        if (!error && data && data.length > 0) {
            missingBranchesNotification.classList.remove('hidden');
        } else {
            missingBranchesNotification.classList.add('hidden');
        }
    }

    // O evento click de navUploaderBtn já foi declarado mais acima com a estrutura do nav.
    // Vamos apenas assegurar de mesclar a chamada de checkMissingBranches() que havia aqui.

    if(generateBtn) generateBtn.addEventListener('click', async () => {
        if (!uploaderHasFile()) return;
        if (uploaderNeedsRoute() && !files.routeFile) {
            window.showToast('error', 'Selecione o arquivo obrigatório Roteirização.');
            checkFiles();
            return;
        }

        generateBtn.disabled = true;
        statusContainer.classList.remove('hidden');
        statusText.textContent = 'Carregando configurações...';
        progressBar.style.width = '2%';

        // Fetch current city map
        const cityBranchMap = await fetchCityBranchMap();

        // Sales imports without a new client file must reuse the registered RCA assignments.
        let existingClientsMap = null;
        if (!files.clientsFile && (files.salesPrevYearFile || files.salesCurrYearFile || files.salesCurrMonthFile || files.notaInvolvesFile1 || files.notaInvolvesFile2)) {
             statusText.textContent = 'Buscando clientes existentes...';
             progressBar.style.width = '10%';
             existingClientsMap = [];
             let hasMore = true;
             let offset = 0;
             const limit = 1000;
             while(hasMore) {
                 const { data, error } = await supabase.from('data_clients')
                    .select('codigo_cliente,rca1,nomecliente,cidade,bairro,razaosocial,cnpj')
                    .order('codigo_cliente')
                    .range(offset, offset + limit - 1);
                 
                 if (error) {
                     AppLog.error("Erro buscar clientes:", error);
                     statusText.textContent = 'Erro ao buscar o cadastro de clientes. A importação foi interrompida.';
                     generateBtn.disabled = false;
                     return;
                 }
                 if (data && data.length > 0) {
                     existingClientsMap.push(...data);
                     offset += limit;
                 } else {
                     hasMore = false;
                 }
             }
        }

        let existingProductsMap = null;
        if (files.productsFile || files.salesPrevYearFile || files.salesCurrYearFile || files.salesCurrMonthFile) {
            statusText.textContent = 'Buscando embalagens cadastradas...';
            existingProductsMap = [];
            for (let offset = 0; ; offset += 1000) {
                const { data, error } = await supabase.from('dim_produtos')
                    .select('codigo,qtde_embalagem_master').order('codigo').range(offset, offset + 999);
                if (error) {
                    AppLog.error('Erro ao buscar embalagens:', error);
                    statusText.textContent = 'Erro ao buscar o cadastro de produtos. A importação foi interrompida.';
                    generateBtn.disabled = false;
                    return;
                }
                existingProductsMap.push(...(data || []));
                if (!data || data.length < 1000) break;
            }
        }
        statusText.textContent = 'Processando...';
        
        const worker = new Worker('src/js/worker.js?v=20261224-estrelas-rounding');
        // Pass files, city map, and conditionally fetched clients
        worker.postMessage({ ...files, cityBranchMap, existingClientsMap, existingProductsMap });

        worker.onmessage = async (event) => {
            const { type, data, status, percentage, message } = event.data;
            if (type === 'progress') {
                statusText.textContent = status;
                progressBar.style.width = `${percentage}%`;
            } else if (type === 'result') {
                statusText.textContent = 'Upload...';
                try {
                    // A previous load may contain vendors missing from this file.
                    // Refuse to retain a positive target outside the reconciled set.
                    // Validate before any write; a zero-goal row can explicitly retire it.
                    if (data.metaEstrelas?.length) {
                        const { ano, mes } = data.metaEstrelas[0];
                        const filiais = [...new Set(data.metaEstrelas.map(r => r.filial))];
                        const uploadedKeys = new Set(data.metaEstrelas.map(r => `${r.filial}/${r.cod_rca}`));
                        const { data: currentTargets, error: targetErr } = await supabase
                            .from('meta_estrelas')
                            .select('filial,cod_rca,calibracao_pos')
                            .eq('ano', ano).eq('mes', mes).in('filial', filiais);
                        if (targetErr) throw new Error('Erro ao validar metas Estrelas existentes: ' + targetErr.message);
                        const missing = (currentTargets || []).filter(r =>
                            Number(r.calibracao_pos) !== 0 && !uploadedKeys.has(`${r.filial}/${r.cod_rca}`));
                        if (missing.length) {
                            throw new Error('Metas Estrelas: a planilha não inclui RCAs com meta já gravada: ' +
                                missing.map(r => `${r.cod_rca} (filial ${r.filial})`).join(', ') +
                                '. Inclua as linhas com as metas corretas (zero, se necessário) antes de importar.');
                        }
                    }
                    // 1. Insert New Cities if any
                    if (data.newCities && data.newCities.length > 0) {
                        statusText.textContent = 'Atualizando Cidades...';
                        const newCityBatch = data.newCities.map(c => ({ cidade: c, filial: null })); // Insert with null filial
                        // Use upsert to avoid conflicts if logic overlaps
                        const { error: cityErr } = await supabase.from('config_city_branches').upsert(newCityBatch, { onConflict: 'cidade', ignoreDuplicates: true });
                        if (cityErr) AppLog.warn('Erro ao inserir novas cidades:', cityErr);
                    }

                    const uploadResult = await enviarDadosParaSupabase(data);
                    
                    // Re-check missing branches after upload
                    await checkMissingBranches();

                    statusText.textContent = 'Sucesso!';
                    progressBar.style.width = '100%';
                    setTimeout(() => {
                        uploaderModal.classList.add('hidden');
                        statusContainer.classList.add('hidden');
                        generateBtn.disabled = false;
                        if (uploadResult?.refreshJobId) {
                            window.showToast('success', 'Dados enviados. A atualização das metas começou em segundo plano.', 'Sucesso');
                            acompanharAtualizacaoMetas(uploadResult.refreshJobId);
                        } else {
                            window.showToast('success', 'Dados atualizados com sucesso!', 'Sucesso');
                            initDashboard();
                        }
                    }, 1500);
                } catch (e) {
                    statusText.innerHTML = `<span class="text-red-500">Erro: ${escapeHtml(e.message)}</span>`;
                    generateBtn.disabled = false;
                }
            } else if (type === 'error') {
                statusText.innerHTML = `<span class="text-red-500">Erro: ${escapeHtml(message)}</span>`;
                generateBtn.disabled = false;
            }
        };
    });

    async function enviarDadosParaSupabase(data) {
        const updateStatus = (msg, percent) => {
            statusText.textContent = msg;
            progressBar.style.width = `${percent}%`;
        };
        let clientsChanged = false;
        let dimensionsChanged = false;
        let refreshJobId = null;

        const retryOperation = async (operation, retries = 3, delay = 1000) => {
            for (let i = 0; i < retries; i++) {
                try {
                    return await operation();
                } catch (error) {
                    if (i === retries - 1) throw error;
                    AppLog.warn(`Tentativa ${i + 1} falhou. Retentando em ${delay}ms...`, error);
                    await new Promise(resolve => setTimeout(resolve, delay));
                    delay *= 2; // Exponential backoff
                }
            }
        };

        const performUpsert = async (table, batch) => {
            await retryOperation(async () => {
                let error;
                if (table === 'data_clients') {
                    // Use Upsert for clients to handle updates gracefully and avoid unique constraint errors
                    const { error: upsertErr } = await supabase.from(table).upsert(batch, { onConflict: 'codigo_cliente' });
                    error = upsertErr;
                } else {
                    const { error: insertErr } = await supabase.from(table).insert(batch);
                    error = insertErr;
                }
                
                if (error) {
                    if (error.code === '42P01') {
                        throw new Error(`Tabela '${table}' não encontrada. Verifique as migrações pendentes do banco antes de importar os arquivos.`);
                    }
                    throw new Error(`Erro ${table}: ${error.message}`);
                }
            });
        };
        const performDimensionUpsert = async (table, batch) => {
             await retryOperation(async () => {
                 const { error } = await supabase.from(table).upsert(batch, { onConflict: 'codigo' });
                 if (error) {
                     if (error.message && (error.message.includes('Could not find the table') || error.message.includes('relation') || error.code === '42P01')) {
                         window.showToast('error', "Erro de Configuração: As tabelas novas (dimensões) não foram encontradas. \n\nVerifique as migrações pendentes do banco antes de importar os arquivos.");
                     }
                     throw new Error(`Erro upsert ${table}: ${error.message}`);
                 }
             });
        };
        const clearTable = async (table) => {
            await retryOperation(async () => {
                const { error } = await supabase.rpc('truncate_table', { table_name: table });
                if (error) throw new Error(`Erro clear ${table}: ${error.message}`);
            });
        };

        // Reduced Batch Size to avoid 60s timeout during heavy inserts
        const BATCH_SIZE = 1500;
        const CONCURRENT_REQUESTS = 10;

        const uploadBatch = async (table, items) => {
            const totalBatches = Math.ceil(items.length / BATCH_SIZE);
            let processedBatches = 0;
            const processChunk = async (chunkIndex) => {
                const start = chunkIndex * BATCH_SIZE;
                const end = start + BATCH_SIZE;
                const batch = items.slice(start, end);
                await performUpsert(table, batch);
                processedBatches++;
                // Progress handled by main sync loop
            };
             const queue = Array.from({ length: totalBatches }, (_, i) => i);
             const worker = async () => {
                 while (queue.length > 0) {
                     const chunkIndex = queue.shift();
                     await processChunk(chunkIndex);
                 }
             };
             await Promise.all(Array.from({ length: Math.min(CONCURRENT_REQUESTS, totalBatches) }, worker));
        };

        // --- Incremental Sync Logic (Chunked for Sales, Row-Hash for Clients) ---
        
        // Sync Logic for Sales (Metadata + Chunking + Batched HTTP Requests)
        const syncSalesChunks = async (tableName, localChunks, progressStart, progressEnd) => {
            updateStatus(`Verificando metadados de ${tableName}...`, progressStart);

            // 1. Get Server Metadata
            const { data: serverMeta, error: metaErr } = await supabase.from('data_metadata').select('chunk_key, chunk_hash').eq('table_name', tableName);
            if (metaErr) throw new Error(`Erro metadados ${tableName}: ${metaErr.message}`);

            const serverMap = new Map();
            if (serverMeta) {
                serverMeta.forEach(m => serverMap.set(m.chunk_key, m.chunk_hash));
            }

            const localKeys = Object.keys(localChunks);
            const totalChunks = localKeys.length;
            let processedChunks = 0;
            const changedKeys = [];

            AppLog.log(`[${tableName}] Total Chunks: ${totalChunks}`);

            // 2. Iterate Chunks
            for (const key of localKeys) {
                const localChunk = localChunks[key];
                const serverHash = serverMap.get(key);

                if (serverHash !== localChunk.hash) {
                    AppLog.log(`[${tableName}] Syncing chunk ${key} (Size: ${localChunk.rows.length})...`);
                    updateStatus(`Sincronizando ${tableName} (${key})...`, progressStart + Math.floor((processedChunks / totalChunks) * (progressEnd - progressStart)));
                    
                    // --- GRANULAR UPLOAD STRATEGY ---
                    // 1. Wipe Data for Month
                    const { error: wipeErr } = await supabase.rpc('begin_sync_chunk', {
                        p_table_name: tableName,
                        p_chunk_key: key
                    });
                    if (wipeErr) throw new Error(`Erro WIPE chunk ${key}: ${wipeErr.message}`);

                    // 2. Batch Append (e.g. 2000 rows per request to avoid Gateway Timeouts)
                    const ROWS_PER_REQUEST = 2000;
                    const CONCURRENCY_LIMIT = 3;
                    const totalRows = localChunk.rows.length;
                    
                    let activePromises = [];
                    for (let i = 0; i < totalRows; i += ROWS_PER_REQUEST) {
                        const batch = localChunk.rows.slice(i, i + ROWS_PER_REQUEST);

                        const uploadTask = retryOperation(async () => {
                            const { error: appendErr } = await supabase.rpc('append_sync_chunk', {
                                p_table_name: tableName,
                                p_rows: batch
                            });
                            if (appendErr) throw new Error(`Erro APPEND chunk ${key} batch ${i}: ${appendErr.message}`);
                        });

                        activePromises.push(uploadTask);

                        // Wait if we hit concurrency limit
                        if (activePromises.length >= CONCURRENCY_LIMIT) {
                            await Promise.all(activePromises);
                            activePromises = [];
                            // Update progress after batch completes
                            const progress = Math.round((Math.min(i + ROWS_PER_REQUEST, totalRows) / totalRows) * 100);
                            updateStatus(`Enviando ${tableName} (${key}): ${progress}%`, progressStart + Math.floor((processedChunks / totalChunks) * (progressEnd - progressStart)));
                        }
                    }

                    // Await any remaining promises
                    if (activePromises.length > 0) {
                        await Promise.all(activePromises);
                        updateStatus(`Enviando ${tableName} (${key}): 100%`, progressStart + Math.floor((processedChunks / totalChunks) * (progressEnd - progressStart)));
                    }

                    // 3. Commit/Finalize
                    const { error: commitErr } = await supabase.rpc('commit_sync_chunk', {
                        p_table_name: tableName,
                        p_chunk_key: key,
                        p_hash: localChunk.hash
                    });
                    if (commitErr) throw new Error(`Erro COMMIT chunk ${key}: ${commitErr.message}`);
                    changedKeys.push(key);

                } else {
                    AppLog.log(`[${tableName}] Chunk ${key} is up-to-date.`);
                }
                processedChunks++;
            }
            updateStatus(`${tableName} sincronizada.`, progressEnd);
            return changedKeys;
        };

        // Legacy Row-Hash Sync (Kept for Clients)
        const syncTable = async (tableName, clientRows, progressStart, progressEnd) => {
            updateStatus(`Sincronizando ${tableName}...`, progressStart);
            
            // 1. Get Server Hashes
            const { data: serverHashes, error } = await supabase.rpc('get_table_hashes', { p_table_name: tableName });
            if (error) throw new Error(`Erro ao buscar hashes de ${tableName}: ${error.message}`);
            
            const serverHashSet = new Set(serverHashes.map(h => h.row_hash));
            const clientHashMap = new Map();
            clientRows.forEach(r => {
                if (r.row_hash) clientHashMap.set(r.row_hash, r);
            });

            // 2. Identify Diffs
            const toInsert = [];
            clientHashMap.forEach((row, hash) => {
                if (!serverHashSet.has(hash)) {
                    toInsert.push(row);
                }
            });

            const toDeleteHashes = [];
            serverHashes.forEach(sh => {
                if (!clientHashMap.has(sh.row_hash)) {
                    toDeleteHashes.push(sh.row_hash);
                }
            });

            AppLog.log(`[${tableName}] Total Client: ${clientRows.length}, Total Server: ${serverHashes.length}`);
            AppLog.log(`[${tableName}] To Insert: ${toInsert.length}, To Delete: ${toDeleteHashes.length}, Unchanged: ${serverHashSet.size - toDeleteHashes.length}`);

            // 3. Perform Deletes (Batch RPC)
            if (toDeleteHashes.length > 0) {
                updateStatus(`Removendo ${toDeleteHashes.length} registros obsoletos de ${tableName}...`, progressStart + 2);
                // Batch deletes to avoid huge payload issues
                const DELETE_BATCH = 5000;
                const totalBatches = Math.ceil(toDeleteHashes.length / DELETE_BATCH);
                const queue = Array.from({ length: totalBatches }, (_, i) => i);

                const worker = async () => {
                    while (queue.length > 0) {
                        const batchIndex = queue.shift();
                        const start = batchIndex * DELETE_BATCH;
                        const end = start + DELETE_BATCH;
                        const batch = toDeleteHashes.slice(start, end);

                        const { error: delErr } = await supabase.rpc('delete_by_hashes', { p_table_name: tableName, p_hashes: batch });
                        if (delErr) throw new Error(`Erro ao deletar de ${tableName}: ${delErr.message}`);
                    }
                };

                await Promise.all(Array.from({ length: Math.min(CONCURRENT_REQUESTS, totalBatches) }, worker));
            }

            // 4. Perform Inserts (Using existing uploadBatch logic)
            if (toInsert.length > 0) {
                updateStatus(`Inserindo ${toInsert.length} novos registros em ${tableName}...`, progressStart + 5);
                await uploadBatch(tableName, toInsert);
            } else {
                updateStatus(`${tableName} já está atualizado.`, progressEnd);
            }
            return { changed: toInsert.length > 0 || toDeleteHashes.length > 0, inserted: toInsert.length, deleted: toDeleteHashes.length };
        };

        try {
            // Compare all supplied dimensions before any writes. Sales files also
            // carry these lists, so their presence alone does not invalidate history.
            const dimensionChanges = await Promise.all([
                changedDimensionRows(supabase, 'dim_supervisores', data.newSupervisors),
                changedDimensionRows(supabase, 'dim_produtos', data.newProducts),
                changedDimensionRows(supabase, 'dim_vendedores', data.newVendors),
                changedDimensionRows(supabase, 'dim_fornecedores', data.newProviders)
            ]);
            const clientSummaryChanged = await clientSummaryNeedsRefresh(supabase, data.clients);
            const [changedSupervisors, changedProducts, changedVendors, changedProviders] = dimensionChanges;
            dimensionsChanged = dimensionChanges.some(rows => rows.length > 0);
            // 0. Update Dimensions First
            if (changedSupervisors && changedSupervisors.length > 0) {
                 updateStatus('Atualizando Supervisores...', 1);
                 await performDimensionUpsert('dim_supervisores', changedSupervisors);
            }
            if (changedProducts && changedProducts.length > 0) {
                 updateStatus('Atualizando Produtos...', 1);
                 await performDimensionUpsert('dim_produtos', changedProducts);
            }
            if (changedVendors && changedVendors.length > 0) {
                 updateStatus('Atualizando Vendedores...', 2);
                 await retryOperation(async () => {
                     const { error } = await supabase.rpc('upsert_dim_vendedores', { p_vendors: changedVendors });
                     if (error) throw new Error('Erro ao atualizar dim_vendedores: ' + error.message);
                 });
            }
            if (changedProviders && changedProviders.length > 0) {
                 updateStatus('Atualizando Fornecedores...', 3);
                 await performDimensionUpsert('dim_fornecedores', changedProviders);
            }
            if (data.productStock !== null && data.productStock !== undefined) {
                 updateStatus('Atualizando Estoque de Produtos...', 4);
                 await retryOperation(async () => {
                     const { error } = await supabase.rpc('update_products_stock', { p_stock_data: data.productStock });
                     if (error) throw new Error('Erro ao atualizar estoque_filial: ' + error.message);
                 });
            }

            // Sales Tables (Use Chunk Sync)
            const changedSalesPeriods = new Set();
            if (data.historyChunks) {
                for (const key of await syncSalesChunks('data_history', data.historyChunks, 10, 40)) changedSalesPeriods.add(key);
            }
            if (data.detailedChunks) {
                for (const key of await syncSalesChunks('data_detailed', data.detailedChunks, 40, 70)) changedSalesPeriods.add(key);
            }
            
            // Clients Table (Use Row Sync)
            if (data.clients && data.clients.length > 0) {
                const clientSync = await syncTable('data_clients', data.clients, 70, 75);
                clientsChanged = clientSync.changed && clientSummaryChanged;
            }

            // New Tables
            if (data.innovations && data.innovations.length > 0) {
                updateStatus('Atualizando Inovações...', 76);
                await clearTable('data_innovations');
                await uploadBatch('data_innovations', data.innovations);
            }
                        if (data.notaPerfeita && data.notaPerfeita.length > 0) {
                updateStatus('Atualizando Nota Involves...', 78);
                try {
                    // Find unique year/month combinations to delete
                    const periodsToDelete = new Set();
                    data.notaPerfeita.forEach(item => {
                        if (item.ano && item.mes) {
                            periodsToDelete.add(`${item.ano}-${item.mes}`);
                        }
                    });
                    
                    // Delete old data for each period
                    for (const period of periodsToDelete) {
                        const [ano, mes] = period.split('-');
                        await retryOperation(async () => {
                            const { error } = await supabase.from('data_nota_perfeita').delete().match({ ano: parseInt(ano, 10), mes: parseInt(mes, 10) });
                            if (error) throw error;
                        });
                    }
                } catch (e) {
                    AppLog.error('Erro ao limpar dados antigos da Loja Perfeita:', e);
                }
                
                await uploadBatch('data_nota_perfeita', data.notaPerfeita);
            }

            if (data.metaEstrelas && data.metaEstrelas.length > 0) {
                updateStatus('Atualizando Metas Estrelas...', 79);
                const { error: meErr } = await supabase.from('meta_estrelas').upsert(data.metaEstrelas, { onConflict: 'filial, cod_rca, mes, ano' });
                if (meErr) throw new Error(`Erro Metas Estrelas: ${meErr.message}`);
            }

            if (data.routeRows) {
                updateStatus('Salvando Roteirização...', 90);
                const { data: saved } = await retryOperation(async () => {
                    const result = await supabase.rpc('save_evolution_monitor_sources_v1', { p_routes: data.routeRows, p_orders: data.routeOrders });
                    if (result.error) throw new Error('Erro ao salvar Roteirização: ' + result.error.message);
                    return result;
                });
                if (saved?.count !== data.routeRows.length) throw new Error('O banco não confirmou todas as linhas da Roteirização.');
            }

            // CHUNKED CACHE REFRESH LOGIC
            // Sales affect only supplied months. Cadastros can change historical classifications.
            const rebuildHistory = clientsChanged || dimensionsChanged;
            const periodKeys = new Set(changedSalesPeriods);
            if (rebuildHistory) {
                const { data: existingPeriods, error: periodErr } = await supabase.rpc('elma_get_dashboard_refresh_periods');
                if (periodErr) throw new Error(`Erro ao buscar períodos para atualização: ${periodErr.message}`);
                for (const entry of existingPeriods || []) {
                    const year = Number(entry.ano);
                    const month = Number(entry.mes);
                    if (!Number.isInteger(year) || year < 1 || year > 9998 || !Number.isInteger(month) || month < 1 || month > 12) {
                        throw new Error('Período inválido no processamento do resumo.');
                    }
                    periodKeys.add(`${year}-${String(month).padStart(2, '0')}`);
                }
            }
            const periods = [...periodKeys].sort();
            // Validate every period before rebuilding any cache.
            if (periods.some(key => !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(key))) {
                throw new Error('Período inválido no processamento do resumo.');
            }
            if (periods.length) {
                const periodPayload = periods.map(key => {
                    const [year, month] = key.split('-').map(Number);
                    return { year, month };
                });
                updateStatus(`Agendando atualização de ${periodPayload.length} período(s)...`, 96);
                const { data: queued } = await retryOperation(async () => {
                    const result = await supabase.rpc('elma_enqueue_dashboard_goal_refresh', { p_periods: periodPayload });
                    if (result.error) throw new Error(`Erro ao agendar atualização das metas: ${result.error.message}`);
                    return result;
                });
                refreshJobId = queued?.job_id || null;
                if (!refreshJobId) throw new Error('O banco não confirmou o agendamento da atualização das metas.');
                // The durable DB queue is the source of truth. Wake the Edge worker
                // without awaiting it so the browser can finish the upload immediately.
                supabase.functions.invoke('dashboard-goal-refresh', { body: { job_id: refreshJobId } })
                    .then(({ error }) => { if (error) AppLog.warn('A fila foi gravada; o worker automático tentará novamente.', error); })
                    .catch(error => AppLog.warn('A fila foi gravada; o worker automático tentará novamente.', error));
                updateStatus('Envio concluído. Metas em atualização no servidor.', 100);
            } else {
                updateStatus('Nenhum resumo mensal precisa ser atualizado.', 100);
            }
            if (window.userRole === 'adm') {
                Promise.resolve(window.refreshCommercialContactsBadge?.())
                    .catch(error => AppLog.warn('Não foi possível atualizar o aviso de novos vendedores.', error));
            }
            return { refreshJobId };


        } catch (error) {
            AppLog.error(error);
            throw error;
        }
    }

    async function acompanharAtualizacaoMetas(jobId) {
        let stopped = false;
        const check = async () => {
            if (stopped || !document.visibilityState || document.visibilityState === 'hidden') {
                if (!stopped) setTimeout(check, 15000);
                return;
            }
            try {
                const { data, error } = await supabase.rpc('elma_dashboard_goal_refresh_status', { p_run_id: jobId });
                if (error) throw error;
                const job = Array.isArray(data) ? data.find(item => item.id === jobId) : null;
                if (!job) { stopped = true; return; }
                if (job.status === 'succeeded') {
                    stopped = true;
                    clearGoalsQueryCache();
                    initDashboard();
                    window.showToast('success', 'Metas e filtros atualizados.', 'Atualização concluída');
                    return;
                }
                if (job.status === 'failed') {
                    stopped = true;
                    window.showToast('error', 'O processamento das metas falhou. Consulte o Administrador Master para ver o erro e tentar novamente.', 'Atualização pendente');
                    return;
                }
            } catch (error) {
                AppLog.warn('Não foi possível consultar o andamento da atualização das metas.', error);
            }
            if (!stopped) setTimeout(check, 5000);
        };
        setTimeout(check, 3000);
    }

    // --- Dashboard Data Logic ---


    // Boxes Logic
    let boxesFilterDebounceTimer;
    let boxesSelectedFiliais = [];
    let boxesSelectedCidades = [];
    let boxesSelectedSupervisores = [];
    let boxesSelectedVendedores = [];
    let boxesSelectedFornecedores = [];
    let boxesSelectedProducts = [];
    let boxesSelectedTiposVenda = [];
    let boxesSelectedRedes = [];
    let boxesSelectedCategorias = [];
    let boxesTrendActive = false; // State for Trend Toggle

    const handleBoxesFilterChange = async () => {
        clearTimeout(boxesFilterDebounceTimer);
        boxesFilterDebounceTimer = setTimeout(async () => {
            const viewFilters = {
                p_filial: boxesSelectedFiliais.length > 0 ? boxesSelectedFiliais : null,
                p_cidade: boxesSelectedCidades.length > 0 ? boxesSelectedCidades : null,
                p_supervisor: boxesSelectedSupervisores.length > 0 ? boxesSelectedSupervisores : null,
                p_vendedor: boxesSelectedVendedores.length > 0 ? boxesSelectedVendedores : null,
                p_fornecedor: boxesSelectedFornecedores.length > 0 ? boxesSelectedFornecedores : null,
                p_produto: boxesSelectedProducts.length > 0 ? boxesSelectedProducts : null,
                p_tipovenda: boxesSelectedTiposVenda.length > 0 ? boxesSelectedTiposVenda : null,
            p_rede: boxesSelectedRedes.length > 0 ? boxesSelectedRedes : null,

                p_categoria: boxesSelectedCategorias.length > 0 ? boxesSelectedCategorias : null,
                p_ano: boxesAnoFilter.value === 'todos' ? null : boxesAnoFilter.value,
                p_mes: boxesMesFilter.value === '' ? null : boxesMesFilter.value
            };

            // Filters for dropdowns should NOT include the product itself to avoid signature mismatch
            // and usually we don't want selecting a product to filter the other dropdowns backwards in this context.
            const { p_produto, ...dropdownFilters } = viewFilters;
            
            await loadBoxesFilters(dropdownFilters);
            await loadBoxesView();
        }, 500);
    };

    async function loadBoxesFilters(currentFilters) {
        // Exclude p_produto from filter fetch to prevent self-filtering if that's desired behavior?
        // Usually dependent filters (Supplier -> Product) mean selection in Supplier narrows Product.
        // But selection in Product shouldn't necessarily narrow Supplier in a way that hides the current selection?
        // For now, pass all filters as is standard.
        
        const { data, error } = await supabase.rpc('get_dashboard_filters', currentFilters);
        if (error) {
            AppLog.error('Error refreshing boxes filters:', error);
            return;
        }

        if (data) {
             // Update Dropdowns (Re-render options)
             // Note: We do NOT reset the selected arrays here, we just re-render the available options.
             // If a selected item is no longer in the returned data, it remains in the selected array (logic in setupDefaultMultiSelect handles check status based on array)
             // However, visually it won't be in the list.

             window.setupDefaultMultiSelect(boxesFilialFilterBtn, boxesFilialFilterDropdown, boxesFilialFilterDropdown, data.filiais, boxesSelectedFiliais);
             window.setupDefaultMultiSelect(boxesSupervisorFilterBtn, boxesSupervisorFilterDropdown, boxesSupervisorFilterDropdown, data.supervisors, boxesSelectedSupervisores);
             window.setupDefaultMultiSelect(boxesVendedorFilterBtn, boxesVendedorFilterDropdown, boxesVendedorFilterList, data.vendedores, boxesSelectedVendedores, boxesVendedorFilterSearch);
             window.setupDefaultMultiSelect(boxesFornecedorFilterBtn, boxesFornecedorFilterDropdown, boxesFornecedorFilterList, data.fornecedores, boxesSelectedFornecedores, boxesFornecedorFilterSearch, true);
             window.setupDefaultMultiSelect(boxesCidadeFilterBtn, boxesCidadeFilterDropdown, boxesCidadeFilterList, data.cidades, boxesSelectedCidades, boxesCidadeFilterSearch);
             window.setupDefaultMultiSelect(boxesProdutoFilterBtn, boxesProdutoFilterDropdown, boxesProdutoFilterList, data.produtos || [], boxesSelectedProducts, boxesProdutoFilterSearch, true);
             window.setupDefaultMultiSelect(boxesTipovendaFilterBtn, boxesTipovendaFilterDropdown, boxesTipovendaFilterDropdown, data.tipos_venda || [], boxesSelectedTiposVenda);
             const redes1 = ['C/ REDE', 'S/ REDE', ...(data.redes || [])];
             window.setupDefaultMultiSelect(boxesRedeFilterBtn, boxesRedeFilterDropdown, boxesRedeFilterList, redes1, boxesSelectedRedes, boxesRedeFilterSearch);
             window.setupDefaultMultiSelect(boxesCategoriaFilterBtn, boxesCategoriaFilterDropdown, boxesCategoriaFilterList, data.categorias || [], boxesSelectedCategorias, boxesCategoriaFilterSearch);
        }
    }

    if (boxesAnoFilter) boxesAnoFilter.addEventListener('change', handleBoxesFilterChange);
    if (boxesMesFilter) boxesMesFilter.addEventListener('change', handleBoxesFilterChange);

    if (boxesTrendToggleBtn) {
        boxesTrendToggleBtn.addEventListener('click', () => {
            boxesTrendActive = !boxesTrendActive;
            const span = document.getElementById('boxes-trend-text');
            
            if (boxesTrendActive) {
                boxesTrendToggleBtn.classList.remove('text-orange-500', 'hover:text-orange-400');
                boxesTrendToggleBtn.classList.add('text-purple-500', 'hover:text-purple-400');
                if (span) span.textContent = 'Ver Realizado';
            } else {
                boxesTrendToggleBtn.classList.remove('text-purple-500', 'hover:text-purple-400');
                boxesTrendToggleBtn.classList.add('text-orange-500', 'hover:text-orange-400');
                if (span) span.textContent = 'Calcular Tendência';
            }
            
            // Re-render only (data already has trend info if RPC updated)
            // But we need to make sure we have the data. 
            // Ideally we re-fetch if we suspect cache is stale, but usually RPC returns trend info always if available.
            // Let's just re-render first.
            loadBoxesView(); 
        });
    }

    // Boxes Export Logic
    let currentBoxesTableData = [];

    if (boxesExportBtn) {
        boxesExportBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            boxesExportDropdown.classList.toggle('hidden');
        });
    }

    if (boxesExportExcelBtn) {
        boxesExportExcelBtn.addEventListener('click', () => {
            exportBoxesTable('excel');
            boxesExportDropdown.classList.add('hidden');
        });
    }

    if (boxesExportPdfBtn) {
        boxesExportPdfBtn.addEventListener('click', () => {
            exportBoxesTable('pdf');
            boxesExportDropdown.classList.add('hidden');
        });
    }

    function exportBoxesTable(format) {
        if (!currentBoxesTableData || currentBoxesTableData.length === 0) {
            window.showToast('error', 'Sem dados para exportar.');
            return;
        }

        const filters = {
            Ano: boxesAnoFilter.value !== 'todos' ? boxesAnoFilter.value : 'Todos',
            Mes: boxesMesFilter.options[boxesMesFilter.selectedIndex]?.text || 'Todos',
            Filiais: boxesSelectedFiliais.length > 0 ? boxesSelectedFiliais.join(', ') : 'Todas',
            Supervisores: boxesSelectedSupervisores.length > 0 ? `${boxesSelectedSupervisores.length} selecionados` : 'Todos',
            Fornecedores: boxesSelectedFornecedores.length > 0 ? `${boxesSelectedFornecedores.length} selecionados` : 'Todos',
            Vendedores: boxesSelectedVendedores.length > 0 ? `${boxesSelectedVendedores.length} selecionados` : 'Todos',
            Cidades: boxesSelectedCidades.length > 0 ? `${boxesSelectedCidades.length} selecionadas` : 'Todas',
            Redes: boxesSelectedRedes.length > 0 ? `${boxesSelectedRedes.length} selecionadas` : 'Todas'
        };

        const reportData = currentBoxesTableData.map(row => ({
            "Código": row.produto,
            "Descrição": row.descricao,
            "Caixas": row.caixas,
            "Faturamento": row.faturamento,
            "Peso (kg)": row.peso,
            "Posit.": row.clientes || 0,
            "Estoque (cx)": row.estoque || 0,
            "Tend. EstQ (dias)": row.tend_estq || 0,
            "Última Saída": row.ultima_venda ? row.ultima_venda.split('T')[0].split('-').reverse().join('/') : '-'
        }));

        if (format === 'excel') {
            // Create workbook
            const wb = XLSX.utils.book_new();
            
            // Prepare Filter Info rows
            const filterInfo = [
                ["Relatório de Produtos por Caixas"],
                ["Gerado em:", new Date().toLocaleString('pt-BR')],
                [],
                ["Filtros Aplicados:"],
                ...Object.entries(filters).map(([k, v]) => [k, v]),
                []
            ];

            // Create Worksheet
            const ws = XLSX.utils.aoa_to_sheet(filterInfo);
            
            // Append Data starting at row after filters
            XLSX.utils.sheet_add_json(ws, reportData, { origin: -1 });

            // Apply styles
            applyExcelStyles(ws);

            // Append sheet
            XLSX.utils.book_append_sheet(wb, ws, "Produtos");

            // Download
            XLSX.writeFile(wb, `Relatorio_Caixas_${new Date().toISOString().slice(0,10)}.xlsx`);

        } else if (format === 'pdf') {
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF();

            doc.setFontSize(16);
            doc.text("Relatório de Produtos por Caixas", 14, 15);
            
            doc.setFontSize(10);
            doc.text(`Gerado em: ${new Date().toLocaleString('pt-BR')}`, 14, 22);

            let yPos = 30;
            doc.text("Filtros Aplicados:", 14, yPos);
            yPos += 5;
            
            doc.setFontSize(9);
            Object.entries(filters).forEach(([k, v]) => {
                doc.text(`${k}: ${v}`, 14, yPos);
                yPos += 5;
            });

            // Table
            doc.autoTable({
                startY: yPos + 5,
                head: [['Código', 'Descrição', 'Caixas', 'Faturamento', 'Peso (kg)', 'Estoque', 'Tend.', 'Última Venda']],
                body: reportData.map(r => [
                    r["Código"],
                    r["Descrição"],
                    formatInteger(r["Caixas"]),
                    formatCurrency(r["Faturamento"]),
                    formatTons(r["Peso (kg)"], 1),
                    formatDecimal1(r["Estoque (cx)"]) + " cx",
                    formatInteger(r["Tend. EstQ (dias)"]) + " d",
                    r["Última Venda"]
                ]),
                theme: 'striped',
                headStyles: { fillColor: [22, 163, 74] }, // Emerald-600
                styles: { fontSize: 8 }
            });

            doc.save(`Relatorio_Caixas_${new Date().toISOString().slice(0,10)}.pdf`);
        }
    }

    document.addEventListener('click', (e) => {
        const dropdowns = [boxesFilialFilterDropdown, boxesProdutoFilterDropdown, boxesSupervisorFilterDropdown, boxesVendedorFilterDropdown, boxesFornecedorFilterDropdown, boxesCidadeFilterDropdown, boxesTipovendaFilterDropdown, boxesCategoriaFilterDropdown, boxesRedeFilterDropdown];
        const btns = [boxesFilialFilterBtn, boxesProdutoFilterBtn, boxesSupervisorFilterBtn, boxesVendedorFilterBtn, boxesFornecedorFilterBtn, boxesCidadeFilterBtn, boxesTipovendaFilterBtn, boxesCategoriaFilterBtn, boxesRedeFilterBtn];
        let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);
        
        // Close export dropdown if clicked outside
        if (boxesExportDropdown && !boxesExportDropdown.classList.contains('hidden') && !boxesExportDropdown.contains(e.target) && !boxesExportBtn.contains(e.target)) {
            boxesExportDropdown.classList.add('hidden');
        }

        if (anyClosed && !boxesView.classList.contains('hidden')) {
            handleBoxesFilterChange();
        }
    });

    if (boxesClearFiltersBtn) {
        boxesClearFiltersBtn.addEventListener('click', () => {
            boxesAnoFilter.value = 'todos';
            boxesAnoFilter.dispatchEvent(new Event('change', { bubbles: true }));
            boxesMesFilter.value = '';
            boxesMesFilter.dispatchEvent(new Event('change', { bubbles: true }));
            clearArrays(boxesSelectedFiliais, boxesSelectedProducts, boxesSelectedSupervisores, boxesSelectedVendedores, boxesSelectedFornecedores, boxesSelectedCidades, boxesSelectedTiposVenda, boxesSelectedCategorias, boxesSelectedRedes);
            boxesTrendActive = false; // Reset Trend
            updateEl('boxes-trend-text', 'Calcular Tendência');
            if(boxesTrendToggleBtn) {
                boxesTrendToggleBtn.classList.remove('text-purple-500', 'hover:text-purple-400');
                boxesTrendToggleBtn.classList.add('text-orange-500', 'hover:text-orange-400');
            }
            initBoxesFilters().then(loadBoxesView);
        });
    }

    async function initBoxesFilters() {
        const filters = {
            p_ano: null,
            p_mes: null,
            p_filial: [],
            p_cidade: [],
            p_supervisor: [],
            p_vendedor: [],
            p_fornecedor: [],
            p_tipovenda: [],
            p_rede: [],
            p_categoria: []
        };
        const { data: filterData, error } = await supabase.rpc('get_dashboard_filters', filters);
        if (error) AppLog.error('Error fetching boxes filters:', error);
        if (!filterData) return;

        // Ensure availableFiltersState is populated so chunking works correctly if this is the first page loaded
        if (filterData.filiais && filterData.filiais.length > 0) {
            availableFiltersState.filiais = filterData.filiais;
        }
        if (filterData.fornecedores && filterData.fornecedores.length > 0) {
            availableFiltersState.fornecedores = filterData.fornecedores;
        }

        if (filterData.anos && boxesAnoFilter) {
            const currentVal = boxesAnoFilter.value;
            // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
            boxesAnoFilter.innerHTML = generateYearOptionsHtml(filterData.anos);
            if (currentVal && currentVal !== 'todos') boxesAnoFilter.value = currentVal;
            else if (filterData.anos.length > 0) boxesAnoFilter.value = filterData.anos[0];
            enhanceSelectToCustomDropdown(boxesAnoFilter);
        }

        if (boxesMesFilter && boxesMesFilter.options.length <= 1) {
            boxesMesFilter.innerHTML = generateMonthOptionsHtml('Todos', '', false);
            enhanceSelectToCustomDropdown(boxesMesFilter);
        }

        window.setupDefaultMultiSelect(boxesFilialFilterBtn, boxesFilialFilterDropdown, boxesFilialFilterDropdown, filterData.filiais, boxesSelectedFiliais);
        window.setupDefaultMultiSelect(boxesSupervisorFilterBtn, boxesSupervisorFilterDropdown, boxesSupervisorFilterDropdown, filterData.supervisors, boxesSelectedSupervisores);
        window.setupDefaultMultiSelect(boxesVendedorFilterBtn, boxesVendedorFilterDropdown, boxesVendedorFilterList, filterData.vendedores, boxesSelectedVendedores, boxesVendedorFilterSearch);
        window.setupDefaultMultiSelect(boxesFornecedorFilterBtn, boxesFornecedorFilterDropdown, boxesFornecedorFilterList, filterData.fornecedores, boxesSelectedFornecedores, boxesFornecedorFilterSearch, true);
        window.setupDefaultMultiSelect(boxesCidadeFilterBtn, boxesCidadeFilterDropdown, boxesCidadeFilterList, filterData.cidades, boxesSelectedCidades, boxesCidadeFilterSearch);
        window.setupDefaultMultiSelect(boxesTipovendaFilterBtn, boxesTipovendaFilterDropdown, boxesTipovendaFilterDropdown, filterData.tipos_venda || [], boxesSelectedTiposVenda);
        const redes2 = ['C/ REDE', 'S/ REDE', ...(filterData.redes || [])];
        window.setupDefaultMultiSelect(boxesRedeFilterBtn, boxesRedeFilterDropdown, boxesRedeFilterList, redes2, boxesSelectedRedes, boxesRedeFilterSearch);
        window.setupDefaultMultiSelect(boxesCategoriaFilterBtn, boxesCategoriaFilterDropdown, boxesCategoriaFilterList, filterData.categorias || [], boxesSelectedCategorias, boxesCategoriaFilterSearch);
        
        // Products - filterData.produtos
        window.setupDefaultMultiSelect(boxesProdutoFilterBtn, boxesProdutoFilterDropdown, boxesProdutoFilterList, filterData.produtos || [], boxesSelectedProducts, boxesProdutoFilterSearch, true);
    }

    
    // Chunking / Merge Logic for Boxes Dashboard
    function mergeBoxesDashboardData(accumulated, newData) {
        if (!accumulated) return JSON.parse(JSON.stringify(newData)); // Deep copy first chunk

        // 1. Merge KPIs
        const mergeKpi = (accKpi, newKpi) => {
            if (!accKpi) return newKpi;
            if (!newKpi) return accKpi;
            accKpi.fat = (Number(accKpi.fat) || 0) + (Number(newKpi.fat) || 0);
            accKpi.peso = (Number(accKpi.peso) || 0) + (Number(newKpi.peso) || 0);
            accKpi.caixas = (Number(accKpi.caixas) || 0) + (Number(newKpi.caixas) || 0);
            accKpi.clientes = (Number(accKpi.clientes) || 0) + (Number(newKpi.clientes) || 0);
            return accKpi;
        };

        accumulated.kpi_current = mergeKpi(accumulated.kpi_current, newData.kpi_current);
        accumulated.kpi_previous = mergeKpi(accumulated.kpi_previous, newData.kpi_previous);
        accumulated.kpi_tri_avg = mergeKpi(accumulated.kpi_tri_avg, newData.kpi_tri_avg);

        // 2. Merge Chart Data
        if (newData.chart_data && newData.chart_data.length > 0) {
            accumulated.chart_data = accumulated.chart_data || [];
            newData.chart_data.forEach(newRow => {
                // The API returns month_index and year for chart data
                let existingRow = accumulated.chart_data.find(r => r.year === newRow.year && r.month_index === newRow.month_index);
                if (existingRow) {
                    existingRow.caixas = (Number(existingRow.caixas) || 0) + (Number(newRow.caixas) || 0);
                    existingRow.faturamento = (Number(existingRow.faturamento) || 0) + (Number(newRow.faturamento) || 0);
                    existingRow.peso = (Number(existingRow.peso) || 0) + (Number(newRow.peso) || 0);
                    existingRow.clientes = (Number(existingRow.clientes) || 0) + (Number(newRow.clientes) || 0);
                } else {
                    accumulated.chart_data.push({ ...newRow });
                }
            });
            // Sort chronologically by year then month_index
            accumulated.chart_data.sort((a, b) => {
                if (a.year !== b.year) return (a.year || 0) - (b.year || 0);
                return (a.month_index || 0) - (b.month_index || 0);
            });
        }

        // 3. Merge Products Table
        if (newData.products_table && newData.products_table.length > 0) {
            accumulated.products_table = accumulated.products_table || [];
            newData.products_table.forEach(newProd => {
                let existingProd = accumulated.products_table.find(p => p.produto === newProd.produto);
                if (existingProd) {
                    existingProd.faturamento = (Number(existingProd.faturamento) || 0) + (Number(newProd.faturamento) || 0);
                    existingProd.peso = (Number(existingProd.peso) || 0) + (Number(newProd.peso) || 0);
                    existingProd.caixas = (Number(existingProd.caixas) || 0) + (Number(newProd.caixas) || 0);
                    existingProd.clientes = (Number(existingProd.clientes) || 0) + (Number(newProd.clientes) || 0);
                    existingProd.estoque = (Number(existingProd.estoque) || 0) + (Number(newProd.estoque) || 0);
                    existingProd.total_caixas_6m = (Number(existingProd.total_caixas_6m) || 0) + (Number(newProd.total_caixas_6m) || 0);
                    
                    // Re-calculate tend_estq: (estoque) / (total_caixas_6m / elapsed_days)
                    existingProd.elapsed_days = Math.max(Number(existingProd.elapsed_days) || 1, Number(newProd.elapsed_days) || 1);
                    if (existingProd.total_caixas_6m > 0 && existingProd.elapsed_days > 0) {
                        let avg_daily = existingProd.total_caixas_6m / existingProd.elapsed_days;
                        existingProd.tend_estq = Math.floor(existingProd.estoque / avg_daily);
                    } else {
                        existingProd.tend_estq = 0;
                    }
                } else {
                    accumulated.products_table.push({ ...newProd });
                }
            });
        }

        // 4. Overwrite Trend Info scalars
        if (newData.trend_info) {
             accumulated.trend_info = accumulated.trend_info || {};
             accumulated.trend_info.allowed = accumulated.trend_info.allowed || newData.trend_info.allowed;
             accumulated.trend_info.factor = newData.trend_info.factor || accumulated.trend_info.factor;
             accumulated.trend_info.current_month_index = newData.trend_info.current_month_index || accumulated.trend_info.current_month_index;
        }

        return accumulated;
    }

let isBoxesViewLoading = false;
async function loadBoxesView() {
    if (isBoxesViewLoading) { console.warn("Boxes view is already loading. Ignoring duplicate call."); return; }
    isBoxesViewLoading = true;
    try {
        window.showDashboardLoading('boxes-view');
        await checkDataVersion();

        if (typeof initBoxesFilters === 'function' && boxesAnoFilter && boxesAnoFilter.options.length <= 1) {
             await initBoxesFilters();
        }

        const filters = {
            p_filial: boxesSelectedFiliais.length > 0 ? boxesSelectedFiliais : null,
            p_cidade: boxesSelectedCidades.length > 0 ? boxesSelectedCidades : null,
            p_supervisor: boxesSelectedSupervisores.length > 0 ? boxesSelectedSupervisores : null,
            p_vendedor: boxesSelectedVendedores.length > 0 ? boxesSelectedVendedores : null,
            p_fornecedor: boxesSelectedFornecedores.length > 0 ? boxesSelectedFornecedores : null,
            p_produto: boxesSelectedProducts.length > 0 ? boxesSelectedProducts : null,
            p_tipovenda: boxesSelectedTiposVenda.length > 0 ? boxesSelectedTiposVenda : null,
            p_rede: boxesSelectedRedes.length > 0 ? boxesSelectedRedes : null,

            p_categoria: boxesSelectedCategorias.length > 0 ? boxesSelectedCategorias : null,
            p_ano: boxesAnoFilter.value === 'todos' ? null : boxesAnoFilter.value,
            p_mes: boxesMesFilter.value === '' ? null : boxesMesFilter.value
        };

        const cacheKey = generateCacheKey('boxes_dashboard_data', filters);
        let data = null;

        const CACHE_TTL = 1000 * 60 * 60 * 24; // 24 Hours TTL
        try {
            const cachedEntry = await getFromCache(cacheKey);
            if (cachedEntry && cachedEntry.timestamp && cachedEntry.data) {
                const age = Date.now() - cachedEntry.timestamp;
                if (age < CACHE_TTL) {
                    AppLog.log('Serving Boxes View from Cache');
                    data = cachedEntry.data;
                }
            }
        } catch (e) { AppLog.warn('Cache error:', e); }

        if (!data) {
            const { data: rpcData, error } = await supabase.rpc('get_boxes_dashboard_data', filters);
            if (error) throw error;
            data = rpcData;
            if (data) saveToCache(cacheKey, data);
        }

        window.hideDashboardLoading('boxes-view');
        if (data) renderBoxesDashboard(data);
    } catch (e) {
        AppLog.error('Error in loadBoxesView:', e);
        window.showToast('error', 'Não foi possível carregar os dados de caixas. Tente novamente.');
    } finally {
        isBoxesViewLoading = false;
        window.hideDashboardLoading('boxes-view');
    }
}


    // Boxes Pagination & Sorting State
    let boxesProductsData = [];
    let boxesCurrentPage = 1;
    const boxesItemsPerPage = 50;
    let boxesSortCol = 'caixas';
    let boxesSortDir = 'desc'; // 'desc', 'asc'


    function renderBoxesProductsTable() {
        const tableBody = document.getElementById('boxesProductTableBody');
        if (!tableBody) return;
        
        let displayData = [...boxesProductsData];

        // 1. Sorting
        if (boxesSortDir !== 'default') { // Kept for safety if initialized to default
            displayData.sort((a, b) => {
                let valA = a[boxesSortCol];
                let valB = b[boxesSortCol];
                
                // Handle nulls
                if (valA === null || valA === undefined) valA = '';
                if (valB === null || valB === undefined) valB = '';

                // Handle strings vs numbers
                if (typeof valA === 'string' && typeof valB === 'string') {
                    valA = valA.toLowerCase();
                    valB = valB.toLowerCase();
                } else {
                    valA = Number(valA) || 0;
                    valB = Number(valB) || 0;
                }

                if (valA < valB) return boxesSortDir === 'asc' ? -1 : 1;
                if (valA > valB) return boxesSortDir === 'asc' ? 1 : -1;
                return 0;
            });
        }

        // Update headers to show sort direction
        document.querySelectorAll('#boxes-products-table th[data-sort]').forEach(th => {
            const col = th.getAttribute('data-sort');
            const iconSpan = th.querySelector('.sort-icon');
            if (iconSpan) {
                if (col === boxesSortCol) {
                    iconSpan.innerHTML = boxesSortDir === 'asc' ? '↑' : '↓';
                } else {
                    iconSpan.innerHTML = '';
                }
            }
        });

        // 2. Pagination
        const totalItems = displayData.length;
        const totalPages = Math.ceil(totalItems / boxesItemsPerPage) || 1;
        if (boxesCurrentPage > totalPages) boxesCurrentPage = totalPages;
        if (boxesCurrentPage < 1) boxesCurrentPage = 1;

        const startIndex = (boxesCurrentPage - 1) * boxesItemsPerPage;
        const endIndex = Math.min(startIndex + boxesItemsPerPage, totalItems);
        
        const pageData = displayData.slice(startIndex, endIndex);

        // Update pagination UI text
        updateEl('boxes-page-start', totalItems > 0 ? startIndex + 1 : 0);
        updateEl('boxes-page-end', endIndex);
        updateEl('boxes-page-total', totalItems);

        // Render rows
        if (pageData.length > 0) {
            tableBody.innerHTML = pageData.map(p => `
                <tr class="table-row">
                    <td class="p-2 text-left">${escapeHtml(p.produto)}</td>
                    <td class="p-2 text-left">${escapeHtml(p.descricao)}</td>
                    <td class="p-2 text-right font-bold text-emerald-400">${escapeHtml(formatInteger(p.caixas || 0))}</td>
                    <td class="p-2 text-right">${escapeHtml(formatCurrency(p.faturamento || 0))}</td>
                    <td class="p-2 text-right">${escapeHtml(formatTons(p.peso || 0, 2))}</td>
                    <td class="p-2 text-right text-slate-300 font-bold">${escapeHtml(formatInteger(p.clientes || 0))}</td>
                    <td class="p-2 text-right text-slate-400 font-bold">${escapeHtml(formatDecimal1(p.estoque || 0))} cx</td>
                    <td class="p-2 text-center font-bold ${
                        (p.tend_estq || 0) <= 14 ? 'text-red-400' :
                        (p.tend_estq || 0) <= 21 ? 'text-yellow-400' :
                        'text-emerald-400'
                    }">${escapeHtml(formatInteger(p.tend_estq || 0))} d</td>
                    <td class="p-2 text-center text-slate-400">${escapeHtml(p.ultima_venda ? p.ultima_venda.split('T')[0].split('-').reverse().join('/') : '-')}</td>
                </tr>
            `).join('');
        } else {
            tableBody.innerHTML = renderTableEmptyState('9', 'Nenhum produto encontrado.', false, 'p-4');
        }

        // Render pagination controls
        const paginationContainer = document.getElementById('boxes-pagination-controls');
        if (paginationContainer) {
            let html = '';
            
            // Prev Button
            html += `<button class="px-2 py-1 bg-slate-800 text-slate-300 rounded hover:bg-white/10 disabled:opacity-50" ${boxesCurrentPage === 1 ? 'disabled' : ''} onclick="window.changeBoxesPage(${boxesCurrentPage - 1})">Anterior</button>`;
            
            // Pages
            for (let i = 1; i <= totalPages; i++) {
                // Show a limited number of pages around current (e.g., current - 2 to current + 2)
                if (i === 1 || i === totalPages || (i >= boxesCurrentPage - 2 && i <= boxesCurrentPage + 2)) {
                    const isCurrent = i === boxesCurrentPage;
                    html += `<button class="px-2 py-1 rounded ${isCurrent ? 'bg-orange-500 text-white font-bold' : 'bg-slate-800 text-slate-300 hover:bg-white/10'}" onclick="window.changeBoxesPage(${i})">${i}</button>`;
                } else if (i === boxesCurrentPage - 3 || i === boxesCurrentPage + 3) {
                    html += `<span class="px-2 py-1 text-slate-500">...</span>`;
                }
            }

            // Next Button
            html += `<button class="px-2 py-1 bg-slate-800 text-slate-300 rounded hover:bg-white/10 disabled:opacity-50" ${boxesCurrentPage === totalPages ? 'disabled' : ''} onclick="window.changeBoxesPage(${boxesCurrentPage + 1})">Próximo</button>`;
            
            paginationContainer.innerHTML = html;
        }
    }

    window.changeBoxesPage = function(page) {
        boxesCurrentPage = page;
        renderBoxesProductsTable();
    };

    // Sorting Click Handlers
    // Attaching event directly since we are already inside DOMContentLoaded or similar setup scope
    const boxesThead = document.querySelector('#boxes-products-table thead');
    if(boxesThead) {
        boxesThead.addEventListener('click', (e) => {
            const th = e.target.closest('th[data-sort]');
            if (!th) return;

            const col = th.getAttribute('data-sort');
            if (boxesSortCol === col) {
                // Cycle: asc -> desc -> asc...
                boxesSortDir = boxesSortDir === 'asc' ? 'desc' : 'asc';
            } else {
                boxesSortCol = col;
                boxesSortDir = 'asc'; // First click starts ascending
            }
            boxesCurrentPage = 1; // Reset to page 1 on sort
            renderBoxesProductsTable();
        });
    }

    window.renderBoxesDashboard = function renderBoxesDashboard(data) {
        // Trend Data Extraction
        const trendInfo = data.trend_info || { allowed: false, factor: 1, current_month_index: -1 };
        const applyTrend = boxesTrendActive && trendInfo.allowed;
        
        // Safe access helpers
        const safeVal = (v) => v || 0;
        const fmtBRL = (v) => formatCurrency(safeVal(v));
        const fmtKg = (v) => formatTons(safeVal(v), 1);
        const fmtCaixas = (v) => formatInteger(safeVal(v));
        
        const fmtVar = (v) => {
            const cls = v >= 0 ? 'text-emerald-400' : 'text-red-400';
            const sign = v > 0 ? '+' : '';
            return `<span class="${cls}">${sign}${formatPercentage(v, 1)}</span>`;
        };

        // Determine View Mode (Year vs Month)
        // If boxesMesFilter is empty -> Year View (Accumulated)
        // If boxesMesFilter has value -> Month View (Specific Month)
        const isYearView = (boxesMesFilter.value === '');

        // --- KPI Logic Update for Trend ---
        const updateBoxKpi = (prefix, key, formatFn) => {
            let curr = safeVal(data.kpi_current[key]);
            const prev = safeVal(data.kpi_previous[key]);
            const tri = safeVal(data.kpi_tri_avg[key]);
            
            let mainDisplayVal = curr;
            let triComparisonVal = curr; // Default: Compare current realized vs Tri Avg

            if (applyTrend) {
                if (isYearView) {
                    // YEAR VIEW + TREND
                    // Main Value: Should be Annual Projection (YTD Realized - Current Realized + Current Trended) / Months * 12
                    // Formula simplified: (YTD_Realized_Excluding_Current + (Current_Realized * Factor)) / Month_Index * 12
                    
                    const filterYear = boxesAnoFilter.value !== 'todos' ? parseInt(boxesAnoFilter.value) : new Date().getFullYear();
                    const currMonthData = (data.chart_data || []).find(d => d.year === filterYear && d.month_index === trendInfo.current_month_index);
                    
                    let currMonthRealized = 0;
                    if (currMonthData) {
                        if (key === 'fat') currMonthRealized = currMonthData.faturamento;
                        else if (key === 'peso') currMonthRealized = currMonthData.peso;
                        else if (key === 'caixas') currMonthRealized = currMonthData.caixas;
                        else if (key === 'clientes') currMonthRealized = currMonthData.clientes || 0;
                    }
                    
                    // Tri Indicator: Trended Current Month vs Tri Avg
                    triComparisonVal = currMonthRealized * trendInfo.factor;
                    
                    // Main Display: Annual Projection
                    // 1. Calculate YTD Realized Excluding Current Month
                    // curr is the total YTD from RPC
                    const ytdExclCurrent = curr - currMonthRealized;
                    
                    // 2. Add Trended Current Month
                    const ytdWithTrend = ytdExclCurrent + triComparisonVal;
                    
                    // 3. Project for Full Year (12 months)
                    // If we are in Jan (index 0), divide by 1 * 12
                    // If we are in Dec (index 11), divide by 12 * 12 (basically identity)
                    const monthsPassed = trendInfo.current_month_index + 1;
                    
                    if (key === 'clientes') {
                        // Clientes distintos na visão anual: exibir apenas o valor Realizado do Ano (curr)
                        // Não somar a tendência do mês, pois os clientes da tendência provavelmente já estão na base acumulada.
                        mainDisplayVal = curr;
                    } else {
                        if (monthsPassed > 0) {
                            mainDisplayVal = (ytdWithTrend / monthsPassed) * 12;
                        } else {
                            mainDisplayVal = ytdWithTrend; // Fallback
                        }
                    }
                    
                } else {
                    // MONTH VIEW + TREND
                    // Main Value: Trended Monthly Value.
                    // Tri Indicator: Trended Monthly Value.
                    mainDisplayVal = curr * trendInfo.factor;
                    triComparisonVal = mainDisplayVal;
                }
            } else {
                // NO TREND
                // In Year View: triComparisonVal should ideally be the current month's realized vs Tri Avg?
                // The prompt says: "no indicador de trimestre... sempre será o mês mais recente contra o trimestre mais recente"
                // So even without trend, if in Year View, Tri comparison is Month vs Month.
                if (isYearView) {
                     const filterYear = boxesAnoFilter.value !== 'todos' ? parseInt(boxesAnoFilter.value) : new Date().getFullYear();
                     // Find max month in data or current month index
                     // If trend is not allowed (e.g. past year), use the last month available in data?
                     // Or just use the average of the year vs tri? Usually it's Month vs Tri.
                     
                     // Let's assume for Year View, Tri indicator is always "Last Active Month" vs "Previous 3 Months Avg".
                     // If we are in 2025 (current), it's Current Month.
                     // If we are in 2024 (past), it's Dec 2024 vs Oct-Nov-Dec 2024 avg? Or Jan 2025 vs Q4 2024?
                     // Simplified: If trend allowed (Current Year), use current month.
                     if (trendInfo.allowed) {
                         const currMonthData = (data.chart_data || []).find(d => d.year === filterYear && d.month_index === trendInfo.current_month_index);
                         if (currMonthData) {
                             if (key === 'fat') triComparisonVal = currMonthData.faturamento;
                             else if (key === 'peso') triComparisonVal = currMonthData.peso;
                             else if (key === 'caixas') triComparisonVal = currMonthData.caixas;
                             else if (key === 'clientes') triComparisonVal = currMonthData.clientes || 0;
                         }
                     } else {
                         // If past year, maybe just leave it as average vs average or hide? 
                         // Logic: "always the most recent month".
                         // For now, let's keep triComparisonVal = curr (which is Total Year) ONLY if we can't isolate month, 
                         // but standard logic suggests we shouldn't compare Year Total vs Monthly Average.
                         // Let's stick to: if chart data exists, pick last month.
                         const filterYear = boxesAnoFilter.value !== 'todos' ? parseInt(boxesAnoFilter.value) : new Date().getFullYear();
                         const monthsData = (data.chart_data || []).filter(d => d.year === filterYear).sort((a,b) => b.month_index - a.month_index);
                         if (monthsData.length > 0) {
                             const lastM = monthsData[0];
                             if (key === 'fat') triComparisonVal = lastM.faturamento;
                             else if (key === 'peso') triComparisonVal = lastM.peso;
                             else if (key === 'caixas') triComparisonVal = lastM.caixas;
                             else if (key === 'clientes') triComparisonVal = lastM.clientes || 0;
                         }
                     }
                }
            }

            const elMain = document.getElementById(`boxes-kpi-${prefix}`);
            if(elMain) elMain.textContent = formatFn(mainDisplayVal);

            const elPrevVal = document.getElementById(`boxes-kpi-${prefix}-prev`);
            const elPrevVar = document.getElementById(`boxes-kpi-${prefix}-prev-var`);
            if(elPrevVal) elPrevVal.textContent = formatFn(prev);
            
            // Year vs Year variation (using Main Display Val which might be Trended Month or Realized Year)
            // If Year View: Realized Year vs Previous Year.
            // If Month View + Trend: Trended Month vs Previous Month (same period prev year).
            // Logic: calcVariation(mainDisplayVal, prev).
            if(elPrevVar) {
                elPrevVar.innerHTML = fmtVar(calcVariation(mainDisplayVal, prev));
            }

            const elTriVal = document.getElementById(`boxes-kpi-${prefix}-tri`);
            const elTriVar = document.getElementById(`boxes-kpi-${prefix}-tri-var`);
            if(elTriVal) elTriVal.textContent = formatFn(tri);
            
            // Tri Variation: Always Monthly (Recent/Trended) vs Tri Avg
            if(elTriVar) {
                elTriVar.innerHTML = fmtVar(calcVariation(triComparisonVal, tri));
            }
        };

        updateBoxKpi('fat', 'fat', fmtBRL);
        updateBoxKpi('peso', 'peso', fmtKg);
        updateBoxKpi('caixas', 'caixas', fmtCaixas);
        updateBoxKpi('clientes', 'clientes', fmtCaixas);
        // Chart (2 datasets: Current vs Previous + Trend if active)
        const monthNames = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
        const labels = [...monthNames];
        const currentYear = new Date().getFullYear(); 
        
        const boxesCurrent = new Array(12).fill(0);
        const boxesPrev = new Array(12).fill(0);
        const chartData = data.chart_data || [];
        
        const filterYear = boxesAnoFilter.value !== 'todos' ? parseInt(boxesAnoFilter.value) : currentYear;
        const prevYear = filterYear - 1;

        chartData.forEach(d => {
            if (d.month_index >= 0 && d.month_index < 12) {
                if (d.year === filterYear) boxesCurrent[d.month_index] = d.caixas;
                if (d.year === prevYear) boxesPrev[d.month_index] = d.caixas;
            }
        });

        const datasets = [
            {
                label: `Ano ${prevYear}`,
                data: boxesPrev,
                borderWidth: 1,
                isPrevious: true
            },
            {
                label: `Ano ${filterYear}`,
                data: boxesCurrent,
                borderWidth: 1,
                isCurrent: true
            }
        ];

        // Chart Trend Logic
        if (applyTrend) {
            // Add "Tendência" Bar
            labels.push('Tendência');
            
            // Calculate Trended Value for the current month
            // We need the realized value of the current month to project
            const currMonthData = chartData.find(d => d.year === filterYear && d.month_index === trendInfo.current_month_index);
            const realizedCaixas = currMonthData ? currMonthData.caixas : 0;
            const trendCaixas = realizedCaixas * trendInfo.factor;

            // Create a dataset for Trend that is empty for months and has value for "Tendência" label
            // BUT simpler: extend current year dataset? No, distinct color.
            // Let's add a new dataset "Tendência" with 13 points (12 null + 1 val)
            // And pad others with 0 or null
            
            // Pad existing
            datasets.forEach(ds => ds.data.push(null));
            
            const trendData = new Array(13).fill(null);
            trendData[12] = trendCaixas;
            
            datasets.push({
                label: `Tendência ${monthNames[trendInfo.current_month_index]}`,
                data: trendData,
                borderWidth: 1,
                isTrend: true
            });
        }

        createChart('boxesChart', 'bar', labels, datasets, (v) => formatChartLabel(v));

        // Table
        boxesProductsData = data.products_table || [];
        currentBoxesTableData = boxesProductsData; // Store for export
        boxesCurrentPage = 1; // reset page on new data
        // default sorting on new data
        boxesSortCol = 'caixas';
        boxesSortDir = 'desc';
        renderBoxesProductsTable();
    };


    // Boxes Filter Elements - MOVED UP

    // State
    let currentCityPage = 0;
    const cityPageSize = 50;
    let totalActiveClients = 0;

    let selectedFiliais = [];
    let selectedCidades = [];
    let selectedSupervisores = [];
    let selectedVendedores = [];
    let selectedFornecedores = [];
    let selectedTiposVenda = [];
    let selectedRedes = [];
    let selectedCategorias = [];
    let currentCharts = {};
    let holidays = [];
    let lastSalesDate = null;
    let currentChartMode = 'faturamento'; // 'faturamento' or 'peso'
    let lastDashboardData = null;

    // Prefetch State
    let availableFiltersState = { filiais: [], supervisors: [], cidades: [], vendedores: [], fornecedores: [], tipos_venda: [], redes: [], categorias: [] };
    let prefetchQueue = [];
    let isPrefetching = false;



    async function initDashboard() {
        window.showDashboardLoading();
        await checkDataVersion();
        const filters = getCurrentFilters();
        await loadFilters(filters);
        await loadMainDashboardData(false, true);
        
        // Fetch filter combinations on demand; speculative reads compete with the visible panels.
        isMainDashboardInitialized = true;
    }

    async function checkDataVersion() {
        try {
            const { data: serverVersion, error } = await supabase.rpc('get_data_version');
            if (error) { AppLog.warn('Erro ao verificar versão:', error); return; }

            const localVersion = localStorage.getItem('dashboard_data_version');
            
            if (serverVersion && serverVersion !== localVersion) {
                AppLog.log('Nova versão de dados detectada. Limpando cache...', serverVersion);
                
                // Clear IndexedDB
                const db = await initDB();
                await db.clear(STORE_NAME);
                clearGoalsQueryCache();
                
                // Update Local Version
                localStorage.setItem('dashboard_data_version', serverVersion);
            }
        } catch (e) {
            AppLog.error('Falha na validação de cache:', e);
        }
    }

    function getCurrentFilters() {
        return {
            p_filial: [...selectedFiliais],
            p_cidade: [...selectedCidades],
            p_supervisor: [...selectedSupervisores],
            p_vendedor: [...selectedVendedores],
            p_fornecedor: [...selectedFornecedores],
            p_ano: anoFilter.value,
            p_mes: mesFilter.value,
            p_tipovenda: [...selectedTiposVenda],
            p_rede: [...selectedRedes],
            p_categoria: [...selectedCategorias]
        };
    }

    async function loadFilters(currentFilters, retryCount = 0) {
        // Cache logic for Filters
        const CACHE_TTL = 1000 * 60 * 5; // 5 minutes for filters
        const cacheKey = generateCacheKey('dashboard_filters', currentFilters);
        
        try {
            const cachedEntry = await getFromCache(cacheKey);
            if (cachedEntry && cachedEntry.timestamp) {
                const age = Date.now() - cachedEntry.timestamp;
                if (age < CACHE_TTL) {
                    AppLog.log('Serving filters from cache (fresh)');
                    if (JSON.stringify(currentFilters) === JSON.stringify(getCurrentFilters())) applyFiltersData(cachedEntry.data);
                    return; 
                }
            }
        } catch (e) { AppLog.warn('Cache error:', e); }

        const { data, error } = await supabase.rpc('get_dashboard_filters', currentFilters);
        if (error) {
            if (retryCount < 1) {
                 await new Promise(r => setTimeout(r, 1000));
                 return loadFilters(currentFilters, retryCount + 1);
            }
            return;
        }

        await saveToCache(cacheKey, data);
        if (JSON.stringify(currentFilters) === JSON.stringify(getCurrentFilters())) applyFiltersData(data);
    }

    /**
     * Helper for default multi-select dropdowns that do not require an immediate visual callback.
     * Hoisted to global scope to reduce repetition across view initialization logic.
     */
    window.setupDefaultMultiSelect = function(btn, dropdown, container, items, selectedArray, searchInput = null, isObject = false) {
        return window.setupMultiSelect(btn, dropdown, container, items, selectedArray, () => {}, isObject, searchInput);
    };

    window.setupMultiSelect = function(btn, dropdown, container, items, selectedArray, labelCallback, isObject = false, searchInput = null) {
        if(!btn || !dropdown) return;
        if (!container) {
            AppLog.warn('Container not found for filter', btn?.id);
            return;
        }

        // ⚡ Bolt Optimization: Pre-calculate Map for O(1) item lookups
        const itemsMap = new Map();
        if (items) {
            for (const item of items) {
                const key = String(isObject ? item.cod : item);
                itemsMap.set(key, item);
            }
        }

        const MAX_ITEMS = 100;
        btn.onclick = (e) => {
        e.stopPropagation();
        const isHidden = dropdown.classList.contains('hidden');
        // Close all dropdowns
        closeAllDropdowns();
        // Restore this one if it was hidden
        if (isHidden) {
            dropdown.classList.remove('hidden');
        }
    };
        
        // ⚡ Bolt Optimization: Attach event listener to container once (Event Delegation)
        // to avoid O(N) DOM queries and listener overhead on every render.
        container.onclick = (e) => {
            const div = e.target.closest('.filter-item-row');
            if (!div) return;
            e.stopPropagation();
            const checkbox = div.querySelector('input');
            if (!checkbox) return;

            if (e.target !== checkbox) checkbox.checked = !checkbox.checked;
            const val = checkbox.value;

            if (checkbox.checked) {
                if (!selectedArray.includes(val)) {
                    selectedArray.push(val);
                }
            } else {
                const idx = selectedArray.indexOf(val);
                if (idx > -1) {
                    selectedArray.splice(idx, 1);
                }
            }
            updateBtnLabel();
            if (labelCallback) labelCallback();
        };

        let debounceTimer;
        const renderItems = (filterText = '') => {
            container.innerHTML = '';
            let filteredItems = items || [];
            if (filterText) {
                const lower = filterText.toLowerCase();
                filteredItems = filteredItems.filter(item => {
                    const nameVal = isObject ? item.name : item;
                    const codVal = isObject ? item.cod : '';
                    return String(nameVal).toLowerCase().includes(lower) || (isObject && String(codVal).toLowerCase().includes(lower));
                });
            }
            
                        // Sort items so selected ones appear first
            // ⚡ Bolt Optimization: Use a Set for O(1) lookups during sorting instead of O(N) array.includes()
            const currentSelectedSet = new Set(selectedArray);
            filteredItems.sort((a, b) => {
                const valA = String(isObject ? a.cod : a);
                const valB = String(isObject ? b.cod : b);
                const isSelectedA = currentSelectedSet.has(valA);
                const isSelectedB = currentSelectedSet.has(valB);

                if (isSelectedA && !isSelectedB) return -1;
                if (!isSelectedA && isSelectedB) return 1;
                return 0;
            });

            const displayItems = filteredItems.slice(0, MAX_ITEMS);

            // 🧹 Tidy Optimization: Batch DOM creation using template strings for better readability and performance
            container.innerHTML = displayItems.map(item => {
                const value = String(isObject ? item.cod : item);
                const label = isObject ? item.name : item;
                const isSelected = currentSelectedSet.has(value);
                return `
                    <div class="flex items-center p-2 hover:bg-white/10 cursor-pointer rounded filter-item-row" data-value="${escapeHtml(value)}">
                        <input type="checkbox" value="${escapeHtml(value)}" class="w-4 h-4 text-teal-600 bg-gray-700 border-gray-600 rounded focus:ring-teal-500 focus:ring-2" ${isSelected ? 'checked' : ''}>
                        <label class="ml-2 text-sm text-slate-200 cursor-pointer flex-1 truncate" title="${escapeHtml(label)}">${escapeHtml(label)}</label>
                    </div>
                `;
            }).join('');

            // ⚡ Bolt Optimization: Use event delegation instead of attaching N listeners inside the loop
            // Event delegation is set up once outside renderItems

            if (filteredItems.length > MAX_ITEMS) {
                const limitMsg = document.createElement('div');
                limitMsg.className = 'p-2 text-xs text-slate-500 text-center border-t border-slate-700 mt-1';
                limitMsg.textContent = `Exibindo ${MAX_ITEMS} de ${filteredItems.length}. Use a busca.`;
                container.appendChild(limitMsg);
            }

            if (filteredItems.length === 0) container.innerHTML = '<div class="p-2 text-sm text-slate-500 text-center">Nenhum item encontrado</div>';
        };
        const updateBtnLabel = () => {
            const span = btn.querySelector('span');
            if (!span) {
                // Fallback if no span, to prevent crash
                return;
            }
            if (selectedArray.length === 0) {
                span.textContent = 'Todas';
                if(btn.id.includes('vendedor') || btn.id.includes('fornecedor') || btn.id.includes('supervisor') || btn.id.includes('tipovenda')) span.textContent = 'Todos';
            } else if (selectedArray.length === 1) {
                const val = selectedArray[0];
                // ⚡ Bolt Optimization: Use pre-calculated Map for O(1) lookup
                const found = itemsMap.get(String(val));
                if (found) span.textContent = isObject ? found.name : found; else span.textContent = val;
            } else { span.textContent = `${selectedArray.length} selecionados`; }
            btn.setAttribute('title', span.textContent);
        };
        renderItems();
        updateBtnLabel();
        if (searchInput) { 
            searchInput.oninput = (e) => {
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => renderItems(e.target.value), 300);
            }; 
            searchInput.onclick = (e) => e.stopPropagation(); 
        }
    }

    window.enhanceSelectToCustomDropdown = function(selectElement) {
        if (!selectElement) return;

        // Return if already enhanced
        if (selectElement.hasAttribute('data-enhanced')) return;
        selectElement.setAttribute('data-enhanced', 'true');

        // Hide original select
        selectElement.style.display = 'none';

        // Create Button
        // Copy select classes, remove appearance-none, add button classes
        const classes = selectElement.className.replace('appearance-none', '').split(' ').filter(c => c.trim() !== '');
        const btnClass = [...new Set([...classes, 'text-left', 'flex', 'justify-between', 'items-center'])].join(' ');

        // Find initial selected option
        const initialSelectedOption = selectElement.options[selectElement.selectedIndex];
        const initialText = initialSelectedOption ? escapeHtml(initialSelectedOption.text) : '';

        // 🧹 Tidy Optimization: Using innerHTML and insertAdjacentHTML for template construction rather than createElement blocks
        const htmlTemplate = `
            <button type="button" class="${btnClass}">
                <span class="truncate">${initialText}</span>
                <svg class="w-3 h-3 text-slate-400 ml-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"></path></svg>
            </button>
            <div class="hidden absolute z-[50] w-max min-w-full max-w-[320px] mt-2 bg-[#1a1920]/95 backdrop-blur-md border border-white/10 rounded-xl shadow-2xl max-h-60 overflow-y-auto custom-scrollbar p-2"></div>
        `;

        selectElement.insertAdjacentHTML('afterend', htmlTemplate);
        const btn = selectElement.nextElementSibling;
        const span = btn.querySelector('span');
        const dropdown = btn.nextElementSibling;

        // Force update visual state without recreating DOM to fix unselected bug on reopen
        const updateVisualState = () => {
            const selectedOpt = selectElement.options[selectElement.selectedIndex];
            if (selectedOpt) {
                span.textContent = selectedOpt.text;
                btn.setAttribute('title', span.textContent);
            } else {
                span.textContent = '';
                btn.removeAttribute('title');
            }

            Array.from(dropdown.children).forEach((child, index) => {
                const opt = selectElement.options[index];
                if (!opt) return;

                const isSelected = selectElement.selectedIndex === index;
                const cb = child.querySelector('input');
                if (cb) cb.checked = isSelected;

                const lbl = child.querySelector('label');
                if (lbl) {
                    if (isSelected) {
                        lbl.classList.remove('text-slate-200');
                        lbl.classList.add('text-orange-500', 'font-bold');
                    } else {
                        lbl.classList.remove('text-orange-500', 'font-bold');
                        lbl.classList.add('text-slate-200');
                    }
                }
            });
        };

        // ⚡ Bolt Optimization: Attach event listener to container once (Event Delegation)
        dropdown.addEventListener('click', (e) => {
            const itemDiv = e.target.closest('.custom-dropdown-item');
            if (!itemDiv) return;
            e.stopPropagation();

            const idx = parseInt(itemDiv.getAttribute('data-index'));
            if (!isNaN(idx) && selectElement.options[idx]) {
                selectElement.selectedIndex = idx;
                updateVisualState();
                selectElement.dispatchEvent(new Event('change', { bubbles: true }));
            }
            dropdown.classList.add('hidden');
        });

        const renderOptions = () => {
            // 🧹 Tidy Optimization: Batch DOM creation for options
            dropdown.innerHTML = Array.from(selectElement.options).map((opt, index) => {
                const isSelected = selectElement.selectedIndex === index;
                const labelClasses = isSelected ? 'text-orange-500 font-bold' : 'text-slate-200';
                return `
                    <div class="flex items-center p-2 hover:bg-white/10 cursor-pointer rounded custom-dropdown-item" data-value="${escapeHtml(opt.value)}" data-index="${index}">
                        <input type="checkbox" class="w-4 h-4 text-teal-600 bg-gray-700 border-gray-600 rounded focus:ring-teal-500 focus:ring-2 pointer-events-none" readonly ${isSelected ? 'checked' : ''}>
                        <label class="ml-2 text-sm cursor-pointer flex-1 truncate ${labelClasses}" title="${escapeHtml(opt.text)}">${escapeHtml(opt.text)}</label>
                    </div>
                `;
            }).join('');

            updateVisualState();
        };

        renderOptions();

        // Observe changes to the select options
        const observer = new MutationObserver((mutations) => {
            // Re-render full options when DOM changes
            renderOptions();
        });
        observer.observe(selectElement, { childList: true });

        let initialValueOnOpen = selectElement.value;

        // Handle button click
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isHidden = dropdown.classList.contains('hidden');

            // Close all dropdowns
            closeAllDropdowns();

            if (isHidden) {
                updateVisualState(); // Sync visuals just before opening
                dropdown.classList.remove('hidden');
                initialValueOnOpen = selectElement.value; // Store value when opened
            } else {
                dropdown.classList.add('hidden');
                // Trigger change if value changed while open
                if (selectElement.value !== initialValueOnOpen) {
                    selectElement.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
        });

        // Close on click outside
        document.addEventListener('click', (e) => {
            if (!dropdown.classList.contains('hidden') && !dropdown.contains(e.target) && !btn.contains(e.target)) {
                dropdown.classList.add('hidden');
                // We dispatch change if the actual selectElement.value changed since we opened it.
                // However, clicking an option inside the dropdown *already* dispatches a change event?
                // NO, the option click inside `renderOptions` just does `selectElement.value = opt.value` but doesn't dispatch change.
                // It only dispatches change on close!
                // Wait! If it dispatches change on close, and we open another one, it triggers click outside, closing the first, and dispatching change!
                // But why would it flash if value DID NOT change?
                // Let's ensure `initialValueOnOpen` is kept strictly updated!
                if (selectElement.value !== initialValueOnOpen) {
                    initialValueOnOpen = selectElement.value; // Prevent multiple dispatches
                    selectElement.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
        });

        // Update when original select changes its value externally
        selectElement.addEventListener('change', (e) => {
            updateVisualState();
        });
    }

    function applyFiltersData(data) {
        // Capture available options for prefetcher
        availableFiltersState.filiais = data.filiais || [];
        availableFiltersState.supervisors = data.supervisors || [];
        availableFiltersState.cidades = data.cidades || [];
        availableFiltersState.vendedores = data.vendedores || [];
        availableFiltersState.fornecedores = data.fornecedores || []; // Array of objects
        availableFiltersState.tipos_venda = data.tipos_venda || [];
        availableFiltersState.redes = data.redes || [];
        availableFiltersState.categorias = data.categorias || [];


    const updateSingleSelect = (element, items) => {
            const currentVal = element.value;
            // Always add 'Todos' option (value='todos' for year, '' for others)
            const allVal = (element.id === 'ano-filter') ? 'todos' : '';
            // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
            element.innerHTML = generateYearOptionsHtml(items || [], 'Todos', allVal);
            // Logic to set default or preserve selection
            if (currentVal && Array.from(element.options).some(o => o.value === currentVal)) {
                element.value = currentVal;
        } else if (element.id === 'ano-filter' && items && items.length > 0 && currentVal !== 'todos') {
             // Default to first year only if not explicitly 'todos' and 'todos' isn't valid (though we just added it)
             // Actually, if currentVal was 'todos', it matches the first option we added.
             // If currentVal was something else invalid, fallback to items[0].
             // But if we want default 'Todos', we should let it fall through to first option?
             // If the user wants specific year by default on load, logic handles it.
             // If user wants 'Todos' (e.g. clear filters), it matches.
             
             // If currentVal was invalid (e.g. old year not in list), default to Todos (index 0) or First Year?
             // Usually defaulting to 'Todos' (index 0) is safer now that we added it.
             if (!element.value) element.value = 'todos';
            }
        };
        updateSingleSelect(anoFilter, data.anos);
        if (mesFilter.options.length <= 1) { 
            mesFilter.innerHTML = generateMonthOptionsHtml('Todos', '', false);
        }
        window.setupMultiSelect(filialFilterBtn, filialFilterDropdown, filialFilterDropdown, data.filiais, selectedFiliais, () => {});
        window.setupMultiSelect(cidadeFilterBtn, cidadeFilterDropdown, cidadeFilterList, data.cidades, selectedCidades, () => {}, false, cidadeFilterSearch);
        window.setupMultiSelect(supervisorFilterBtn, supervisorFilterDropdown, supervisorFilterDropdown, data.supervisors, selectedSupervisores, () => {});
        window.setupMultiSelect(vendedorFilterBtn, vendedorFilterDropdown, vendedorFilterList, data.vendedores, selectedVendedores, () => {}, false, vendedorFilterSearch);
        window.setupMultiSelect(fornecedorFilterBtn, fornecedorFilterDropdown, fornecedorFilterList, data.fornecedores, selectedFornecedores, () => {}, true, fornecedorFilterSearch);
        window.setupMultiSelect(tipovendaFilterBtn, tipovendaFilterDropdown, tipovendaFilterDropdown, data.tipos_venda, selectedTiposVenda, () => {});
        // Enhance select filters to match multi-select appearance
        const selectsToEnhance = [
            document.getElementById('ano-filter'),
            document.getElementById('mes-filter'),
            document.getElementById('branch-ano-filter'),
            document.getElementById('branch-mes-filter'),
            document.getElementById('boxes-ano-filter'),
            document.getElementById('boxes-mes-filter'),
            document.getElementById('city-ano-filter'),
            document.getElementById('city-mes-filter'),
            document.getElementById('comparison-ano-filter'),
            document.getElementById('comparison-mes-filter'),
            document.getElementById('comparison-pasta-filter')
        ];
        selectsToEnhance.forEach(el => {
            if (el) enhanceSelectToCustomDropdown(el);
        });

        window.setupMultiSelect(categoriaFilterBtn, categoriaFilterDropdown, categoriaFilterList, data.categorias, selectedCategorias, () => {}, false, categoriaFilterSearch);

        // Rede Logic with "Com Rede" and "Sem Rede"
        const redes = ['C/ REDE', 'S/ REDE', ...(data.redes || [])];
        window.setupMultiSelect(redeFilterBtn, redeFilterDropdown, redeFilterList, redes, selectedRedes, () => {}, false, redeFilterSearch);
    }

    document.addEventListener('click', (e) => {
        const dropdowns = [filialFilterDropdown, cidadeFilterDropdown, supervisorFilterDropdown, vendedorFilterDropdown, fornecedorFilterDropdown, tipovendaFilterDropdown, redeFilterDropdown, categoriaFilterDropdown];
        const btns = [filialFilterBtn, cidadeFilterBtn, supervisorFilterBtn, vendedorFilterBtn, fornecedorFilterBtn, tipovendaFilterBtn, redeFilterBtn, categoriaFilterBtn];
        let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);
        if (anyClosed && !mainDashboardView.classList.contains('hidden')) {
            handleFilterChange();
        }
    });

    let mainDashboardRequest = 0;
    let frequencyRequest = 0;
    const frequencyReads = new Map();
    let frequencyPanelKey = null;
    let filterDebounceTimer;
    let lastMainDashboardFiltersStr = "";
    const handleFilterChange = async () => {
        const filters = getCurrentFilters();
        const currentFiltersStr = JSON.stringify(filters);
        if (currentFiltersStr === lastMainDashboardFiltersStr) return; // No changes made
        lastMainDashboardFiltersStr = currentFiltersStr;
        mainDashboardRequest++;
        frequencyRequest++;
        
        clearTimeout(filterDebounceTimer);
        filterDebounceTimer = setTimeout(async () => {
            window.showDashboardLoading();
            try { await loadFilters(filters); } catch (err) { AppLog.error("Failed to load filters:", err); }
            try { await loadMainDashboardData(); } catch (err) { AppLog.error("Failed to load dashboard data:", err); }
            if (!cityView.classList.contains('hidden')) { currentCityPage = 0; await loadCityView(); }
        }, 500);
    };
    anoFilter.onchange = handleFilterChange;
    mesFilter.onchange = handleFilterChange;

    // Unified Fetch & Cache Logic
    
    // Aggregate all requested branches in the database, including distinct clients.
async function fetchDashboardData(filters, isBackground = false, forceRefresh = false) {
        const cacheKey = generateCacheKey('dashboard_data_salty_loss', filters);
        const CACHE_TTL = 1000 * 60 * 60 * 24; // 24 Hours TTL

        // 1. Try Cache
        if (!forceRefresh) {
            try {
                const cachedEntry = await getFromCache(cacheKey);
                if (cachedEntry && cachedEntry.timestamp && cachedEntry.data) {
                    const age = Date.now() - cachedEntry.timestamp;
                    if (age < CACHE_TTL) {
                        if (!isBackground) AppLog.log('Serving from Cache (Instant)');
                        return { data: cachedEntry.data, source: 'cache', timestamp: cachedEntry.timestamp };
                    } else {
                         return { data: cachedEntry.data, source: 'stale', timestamp: cachedEntry.timestamp };
                    }
                }
            } catch (e) { AppLog.warn('Cache error:', e); }
        }

        const { data: finalData, error } = await supabase.rpc('get_main_dashboard_data', filters);
        if (error) {
            AppLog.error('API Error:', error);
            return { data: null, error };
        }

        // 3. Save to Cache
        if (finalData) {
            await saveToCache(cacheKey, finalData);
            if (isBackground) AppLog.log(`[Background] Cached successfully.`);
            return { data: finalData, source: 'api' };
        }
        
        return { data: null, error: new Error("Failed to fetch data") };
    }

    async function fetchMainDashboardGoals(filters, includeEstimates = false) {
        try {
            const normalized = {...filters, imported_only: !includeEstimates, p_fornecedor: DashboardGoals.commercialGroups(filters.p_fornecedor || [])};
            const key = generateCacheKey('dashboard_goals_v3', normalized);
            const cached = await getFromCache(key);
            if (cached?.data && Date.now() - cached.timestamp < 5 * 60 * 1000) return cached.data;
            const {data, error} = await supabase.rpc('get_dashboard_metas', {p_filters: normalized});
            if (error) throw error;
            if (data) await saveToCache(key, data);
            return data;
        } catch (error) {
            AppLog.error('Erro ao carregar metas do dashboard:', error);
            return {error: true, chart_data: []};
        }
    }

    let cityPopulationTable;
    async function loadMainDashboardData(forceRefresh = false, versionChecked = false) {
        const requestId = ++mainDashboardRequest;
        const filters = getCurrentFilters();
        const isCurrent = () => requestId === mainDashboardRequest;
        window.showDashboardLoading();
        try {
            if (!versionChecked) await checkDataVersion();
            if (!isCurrent()) return;
            cityPopulationTable ||= createCityPopulationTable({
                root: document.getElementById('evo-city-population'),
                async loadRows(p_filters) {
                    const { data, error } = await supabase.rpc('get_evolution_city_population_sales_v1', { p_filters });
                    if (error) throw error;
                    return data;
                },
            });
            cityPopulationTable.setFilters(filters);
            const goalsPromise = fetchMainDashboardGoals(filters);
            const dashboardResult = await fetchDashboardData(filters, false, forceRefresh);
            if (!isCurrent()) return;
            if (dashboardResult.error || !dashboardResult.data) {
                window.showToast('error', 'Não foi possível atualizar o dashboard. Tente novamente.');
                return;
            }
            const render = (data, goals) => {
                lastDashboardData = {...data, dashboard_goals: goals};
                renderDashboard(lastDashboardData);
            };
            let data = dashboardResult.data;
            // Make sales usable while goals and complementary charts finish loading.
            render(data, {loading: true, chart_data: []});
            window.hideDashboardLoading();
            const frequencyPromise = loadFrequencyTable(filters, {loading: true, chart_data: []});
            const refreshed = dashboardResult.source === 'stale'
                ? fetchDashboardData(filters, true, true) : Promise.resolve(null);
            const [goals, fresh] = await Promise.all([goalsPromise, refreshed]);
            if (!isCurrent()) return;
            if (fresh?.data) data = fresh.data;
            render(data, goals);
            void loadFrequencyTable(filters, goals);
            // Estimates must never delay imported targets. Skip abandoned filter selections.
            if (!goals?.error && goals?.chart_data?.some(month => month.origem === 'sem_meta')) {
                setTimeout(async () => {
                    if (!isCurrent()) return;
                    const complete = await fetchMainDashboardGoals(filters, true);
                    if (!isCurrent() || complete?.error) return;
                    render(data, complete);
                    void loadFrequencyTable(filters, complete);
                }, 800);
            }
            void fetchLastSalesDate();
            void frequencyPromise.then(() => {
                if (isCurrent()) prefetchViews(filters);
            });
        } catch (error) {
            AppLog.error('Erro ao abrir dashboard:', error);
            if (isCurrent()) window.showToast('error', 'Não foi possível atualizar o dashboard. Tente novamente.');
        } finally {
            if (isCurrent()) window.hideDashboardLoading();
        }
    }

    // Prefetch Background Logic
    let prefetchDebounce;
    async function prefetchViews(filters) {
        clearTimeout(prefetchDebounce);

        const runPrefetch = async () => {
            if (document.hidden) return; // Save resources if tab hidden

            AppLog.log('[Prefetch] Starting background fetch for other views...');

            // 1. Branch Data (Aggregated RPC)
            const branchKey = generateCacheKey('branch_data', filters);
            const cachedBranch = await getFromCache(branchKey);

            if (!cachedBranch) {
                supabase.rpc('get_branch_comparison_data', filters)
                    .then(({ data, error }) => {
                        if (data && !error) saveToCache(branchKey, data);
                    });
            }

            // 2. City Data (First Page Only)
            const cityFilters = { ...filters, p_page: 0, p_limit: 50 };
            const cityKey = generateCacheKey('city_view_data', cityFilters);
            const cachedCity = await getFromCache(cityKey);

            if (!cachedCity) {
                supabase.rpc('get_city_view_data', cityFilters)
                    .then(({ data, error }) => {
                        if (data && !error) saveToCache(cityKey, data);
                    });
            }
        };

        prefetchDebounce = setTimeout(() => {
            if ('requestIdleCallback' in window) {
                requestIdleCallback(() => runPrefetch(), { timeout: 10000 });
            } else {
                setTimeout(runPrefetch, 100);
            }
        }, 5000);
    }

    async function fetchLastSalesDate() {
        if (lastSalesDate) return;

        try {
            const { data, error } = await supabase
                .from('data_detailed')
                .select('dtped')
                .order('dtped', { ascending: false })
                .limit(1)
                .maybeSingle();
            
            if (data && data.dtped) {
                // dtped is timestamp with time zone, e.g., "2026-01-20T14:00:00+00:00"
                // We want just the date part in YYYY-MM-DD for comparison
                lastSalesDate = data.dtped.split('T')[0];
            } else {
                lastSalesDate = null;
            }
        } catch (e) {
            AppLog.error("Error fetching last sales date:", e);
        }
    }

    // --- Background Prefetch Logic ---

    async function queueCommonFilters() {
        AppLog.log('[Background] Iniciando estratégia de pré-carregamento massivo...');
        const currentFilters = getCurrentFilters();
        const baseFilters = {
            p_ano: currentFilters.p_ano,
            p_mes: currentFilters.p_mes,
            p_filial: [], p_cidade: [], p_supervisor: [], p_vendedor: [], p_fornecedor: [], p_tipovenda: []
        };
        
        // Helper to check and add
        const checkAndAdd = async (label, filters) => {
             const key = generateCacheKey('dashboard_data_salty_loss', filters);
             const cached = await getFromCache(key);
             // We check existence only; validity is handled by data version clear
             if (!cached) {
                 addToPrefetchQueue(label, filters);
             }
        };

        const tasks = [];
        
        // 1. Filiais
        availableFiltersState.filiais.forEach(v => tasks.push(checkAndAdd(`Filial: ${v}`, { ...baseFilters, p_filial: [v] })));

        // 2. Supervisors
        availableFiltersState.supervisors.forEach(v => tasks.push(checkAndAdd(`Superv: ${v}`, { ...baseFilters, p_supervisor: [v] })));

        // 3. Cidades
        availableFiltersState.cidades.forEach(v => tasks.push(checkAndAdd(`Cidade: ${v}`, { ...baseFilters, p_cidade: [v] })));

        // 4. Vendedores
        availableFiltersState.vendedores.forEach(v => tasks.push(checkAndAdd(`Vend: ${v}`, { ...baseFilters, p_vendedor: [v] })));

        // 5. Fornecedores (Handle Object Structure)
        availableFiltersState.fornecedores.forEach(v => {
            const cod = v.cod || v; // Handle if object or raw
            tasks.push(checkAndAdd(`Forn: ${cod}`, { ...baseFilters, p_fornecedor: [String(cod)] }));
        });

        // 6. Tipos Venda
        availableFiltersState.tipos_venda.forEach(v => tasks.push(checkAndAdd(`Tipo: ${v}`, { ...baseFilters, p_tipovenda: [v] })));
        
        // 7. Redes
        availableFiltersState.redes.forEach(v => tasks.push(checkAndAdd(`Rede: ${v}`, { ...baseFilters, p_rede: [v] })));

        // 8. Categorias
        availableFiltersState.categorias.forEach(v => tasks.push(checkAndAdd(`Categoria: ${v}`, { ...baseFilters, p_categoria: [v] })));

        // Wait for all checks
        await Promise.all(tasks);

        if (prefetchQueue.length > 0) {
            AppLog.log(`[Background] ${prefetchQueue.length} filtros novos agendados.`);
            processQueue();
        } else {
            AppLog.log('[Background] Todos os filtros comuns já estão em cache.');
        }
    }

    function addToPrefetchQueue(label, filters) {
        // Avoid duplicates in queue
        const key = generateCacheKey('dashboard_data_salty_loss', filters);
        // Simple check if already queued (could be improved)
        if (!prefetchQueue.some(item => item.key === key)) {
            prefetchQueue.push({ label, filters, key });
        }
    }

    async function processQueue() {
        if (isPrefetching || prefetchQueue.length === 0) return;

        isPrefetching = true;
        const task = prefetchQueue.shift();
        
        AppLog.log(`[Background] Processando filtro para: ${task.label} (${prefetchQueue.length} restantes)`);
        
        // We use fetchDashboardData which handles the "Check Cache -> Fetch -> Save Cache" loop
        // We pass isBackground=true to suppress standard logs and enable specific ones
        await fetchDashboardData(task.filters, true);
        
        isPrefetching = false;
        
        // Schedule next task with a delay to yield to main thread (UI responsiveness)
        setTimeout(processQueue, 500); 
    }

    function renderDashboard(data) {
        // Init Holidays
        holidays = data.holidays || [];
        // Calendar is now rendered on modal open

        updateEl('kpi-clients-attended', formatInteger(data.kpi_clients_attended));
        const baseEl = document.getElementById('kpi-clients-base');
        if (data.kpi_clients_base > 0) {
            baseEl.textContent = `de ${formatInteger(data.kpi_clients_base)} na base`;
            baseEl.classList.remove('hidden');
        } else { baseEl.classList.add('hidden'); }

        let currentData = data.monthly_data_current || [];
        let previousData = data.monthly_data_previous || [];
        const monthNames = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
        const targetIndex = data.target_month_index;

        // KPI Calculation Variables
        let currFat, currKg, prevFat, prevKg, triAvgFat, triAvgPeso;
        let kpiTitleFat, kpiTitleKg;
        let currSumsReal = { faturamento: 0, peso: 0 };
        
        // --- KPI LOGIC (Scenario Check) ---
        if (mesFilter.value === '') {
            // SCENARIO A: Month All -> Show Year vs Previous Year (Accumulated)
            
            const sumData = (dataset, useTrend) => {
                let sumFat = 0; 
                let sumKg = 0;
                // Sum available months (0 to 11)
                dataset.forEach(d => {
                    // Check if this month is the trend month and use trend data if applicable
                    if (useTrend && data.trend_allowed && data.trend_data && d.month_index === data.trend_data.month_index) {
                        sumFat += data.trend_data.faturamento;
                        sumKg += data.trend_data.peso;
                    } else {
                        sumFat += d.faturamento;
                        sumKg += d.peso;
                    }
                });
                return { faturamento: sumFat, peso: sumKg };
            };

            const currSums = sumData(currentData, true);
            const prevSums = sumData(previousData, false);

            // New KPI: Real accumulated (without trend)
            currSumsReal = sumData(currentData, false);

            // Logic for Annual Trend Projection (Current Year Only)
            if (data.trend_allowed && data.trend_data) {
                // Formula: (Accumulated YTD + Projected Current Month) / (Months Passed) * 12
                // Note: sumData already includes the Projected Current Month if trend_allowed is true.
                const monthsPassed = data.trend_data.month_index + 1;

                currFat = (currSums.faturamento / monthsPassed) * 12;
                currKg = (currSums.peso / monthsPassed) * 12;
            } else {
                currFat = currSums.faturamento;
                currKg = currSums.peso;
            }

            prevFat = prevSums.faturamento;
            prevKg = prevSums.peso;
            
            kpiTitleFat = `Tend. Anual FAT vs Ano Ant.`;
            kpiTitleKg = `Tend. Anual TON vs Ano Ant.`;

        } else {
            // SCENARIO B: Default (Month vs Month or Filtered Month)
            currSumsReal = { faturamento: 0, peso: 0 }; // explicitly 0 or calculate if needed, though hidden anyway
            
            // [Tidy: The user wants the chart to continue displaying all months even if a month filter is applied.]
            // if (mesFilter.value !== '') {
            //     const selectedMonthIndex = parseInt(mesFilter.value);
            //     currentData = currentData.filter(d => d.month_index === selectedMonthIndex);
            //     previousData = previousData.filter(d => d.month_index === selectedMonthIndex);
            // }

            const currMonthData = currentData.find(d => d.month_index === targetIndex) || { faturamento: 0, peso: 0 };
            const prevMonthData = previousData.find(d => d.month_index === targetIndex) || { faturamento: 0, peso: 0 };

            // Helper for Trend Logic
            const getTrendValue = (key, baseValue) => {
                if (data.trend_allowed && data.trend_data && data.trend_data.month_index === targetIndex) {
                    return data.trend_data[key] || 0;
                }
                return baseValue;
            };

            currFat = getTrendValue('faturamento', currMonthData.faturamento);
            currKg = getTrendValue('peso', currMonthData.peso);
            prevFat = prevMonthData.faturamento;
            prevKg = prevMonthData.peso;

            const mName = monthNames[targetIndex]?.toUpperCase() || "";
            kpiTitleFat = `Tend. FAT ${mName} vs Ano Ant.`;
            kpiTitleKg = `Tend. TON ${mName} vs Ano Ant.`;
        }

        // Variation Calc
        // --- KPI Updates ---
        // Calc indicators for table (Perda/Devolução)
        const processIndicators = (d) => {
            const fat = d.faturamento || 0;
            const fatBase = d.total_sold_base || fat; // Use specific base if available, else fat
            d.perc_perda = fatBase > 0 && Number.isFinite(d.perdas) ? (d.perdas / fatBase) * 100 : null;
            d.perc_devolucao = fatBase > 0 ? (d.devolucao / fatBase) * 100 : null;
        };
        currentData.forEach(processIndicators);
        previousData.forEach(processIndicators);
        if (data.trend_data) processIndicators(data.trend_data);

        // --- NEW KPIs (Bonification, Devolution, Mix) ---
        try {
            // Calculate Totals for Selected Period
            let kpiBonifCurr = 0, kpiBonifPrev = 0;
            let kpiDevolCurr = 0, kpiDevolPrev = 0;
            let kpiMixCurr = 0, kpiMixPrev = 0;
            let kpiTotalSoldBaseCurr = 0;

            let kpiMixCountCurr = 0, kpiMixCountPrev = 0;

            // Current Period Aggregation
            const aggCurrent = (d) => {
                kpiBonifCurr += (d.bonificacao || 0);
                kpiDevolCurr += (d.devolucao || 0);
                // Use total_sold_base if available, else fallback to faturamento
                kpiTotalSoldBaseCurr += (d.total_sold_base !== undefined ? d.total_sold_base : (d.faturamento || 0));
                if (d.mix_pdv >= 0) { kpiMixCurr += d.mix_pdv; kpiMixCountCurr++; }
            };

            // Previous Period Aggregation
            const aggPrevious = (d) => {
                kpiBonifPrev += (d.bonificacao || 0);
                kpiDevolPrev += (d.devolucao || 0);
                if (d.mix_pdv >= 0) { kpiMixPrev += d.mix_pdv; kpiMixCountPrev++; }
            };

            // Use filtered month data if month selected, otherwise all months
            const activeCurrentData = (mesFilter.value !== '') ? currentData.filter(d => d.month_index === targetIndex) : currentData;

            // Logic for Previous:
            // If Month selected, compare to same month prev year.
            // If Year selected, compare ONLY to the months available in the current year.
            let activePreviousData = [];
            if (mesFilter.value !== '') {
                activePreviousData = previousData.filter(d => d.month_index === targetIndex);
            } else {
                // Find the maximum month_index in the current year's data that has actual sales
                const maxCurrentMonthIndex = currentData.length > 0
                    ? Math.max(...currentData.map(d => d.month_index))
                    : -1;

                // Filter previous year's data to only include months up to maxCurrentMonthIndex
                activePreviousData = previousData.filter(d => d.month_index <= maxCurrentMonthIndex);
            }

            // Handle Trend for Current Year/Month
            activeCurrentData.forEach(d => {
                // If viewing Year and this is the trend month, use trend data
                if (data.trend_allowed && data.trend_data && d.month_index === data.trend_data.month_index) {
                    aggCurrent(data.trend_data);
                } else {
                    aggCurrent(d);
                }
            });
            activePreviousData.forEach(aggPrevious);

            // Averages for Mix
            const avgMixCurr = kpiMixCountCurr > 0 ? kpiMixCurr / kpiMixCountCurr : 0;
            const avgMixPrev = kpiMixCountPrev > 0 ? kpiMixPrev / kpiMixCountPrev : 0;

            // Calculate Percentages
            const percBonif = kpiTotalSoldBaseCurr > 0 ? (kpiBonifCurr / kpiTotalSoldBaseCurr) * 100 : 0;
            const percDevol = kpiTotalSoldBaseCurr > 0 ? (kpiDevolCurr / kpiTotalSoldBaseCurr) * 100 : 0;

            const varBonif = calcVariation(kpiBonifCurr, kpiBonifPrev);
            const varDevol = calcVariation(kpiDevolCurr, kpiDevolPrev);
            const varMix = calcVariation(avgMixCurr, avgMixPrev);

            // Render New KPIs
            const fmtBRL = (v) => formatCurrency(v);
            const fmtPerc = (v) => `${formatPercentage((isNaN(v) ? 0 : v), 1)}`;

            // 1. Bonification
            updateEl('kpi-bonif-val', fmtBRL(kpiBonifCurr));
            const elBonifPerc = document.getElementById('kpi-bonif-perc');
            elBonifPerc.textContent = fmtPerc(percBonif);
            elBonifPerc.className = `text-lg font-bold ${percBonif <= 1.5 ? 'text-emerald-400' : 'text-red-400'}`;
            updateEl('kpi-bonif-sec', fmtBRL(kpiTotalSoldBaseCurr));

            // Update Corner Types (05, 11) - Defensive check
            const safeTypes = (typeof selectedTiposVenda !== 'undefined' && Array.isArray(selectedTiposVenda)) ? selectedTiposVenda : [];
            const types = safeTypes.filter(t => t === '5' || t === '11').sort().join(' e ');
            const typeLabel = types ? types : '05 e 11';
            updateEl('kpi-bonif-types', typeLabel);
            updateEl('kpi-bonif-var-types', typeLabel);

            // 2. Bonification Variation
            updateEl('kpi-bonif-var-val', fmtBRL(kpiBonifCurr));
            const elBonifVarPerc = document.getElementById('kpi-bonif-var-perc');
            elBonifVarPerc.textContent = `${varBonif > 0 ? '+' : ''}${formatPercentage(varBonif, 1)}`;
            elBonifVarPerc.className = `text-lg font-bold ${varBonif <= 0 ? 'text-emerald-400' : 'text-red-400'}`;
            updateEl('kpi-bonif-var-sec', fmtBRL(kpiBonifPrev));

            // 3. Devolução
            updateEl('kpi-devol-val', fmtBRL(kpiDevolCurr));
            const elDevolPerc = document.getElementById('kpi-devol-perc');
            elDevolPerc.textContent = fmtPerc(percDevol);
            elDevolPerc.className = `text-lg font-bold ${percDevol > 0 ? 'text-red-400' : 'text-emerald-400'}`;
            updateEl('kpi-devol-sec', fmtBRL(kpiTotalSoldBaseCurr));

            // 4. Devolução Variation
            updateEl('kpi-devol-var-val', fmtBRL(kpiDevolCurr));
            const elDevolVarPerc = document.getElementById('kpi-devol-var-perc');
            elDevolVarPerc.textContent = `${varDevol > 0 ? '+' : ''}${formatPercentage(varDevol, 1)}`;
            elDevolVarPerc.className = `text-lg font-bold ${varDevol <= 0 ? 'text-emerald-400' : 'text-red-400'}`;
            updateEl('kpi-devol-var-sec', fmtBRL(kpiDevolPrev));

            // 5. Mix PDV
            updateEl('kpi-mix-val', formatNumber(avgMixCurr, 2));
            const elMixPerc = document.getElementById('kpi-mix-perc');
            elMixPerc.textContent = `${varMix > 0 ? '+' : ''}${formatPercentage(varMix, 1)}`;
            elMixPerc.className = `text-lg font-bold ${varMix >= 0 ? 'text-emerald-400' : 'text-red-400'}`;
            updateEl('kpi-mix-sec', formatNumber(avgMixPrev, 2));
        } catch (err) {
            AppLog.error('Error updating new KPIs:', err);
        }

        updateKpiCard({
            prefix: 'fat',
            trendVal: currFat,
            prevVal: prevFat,
            fmt: (v) => formatCurrency(v),
            calcVariation
        });
        
        updateKpiCard({
            prefix: 'kg',
            trendVal: currKg,
            prevVal: prevKg,
            fmt: (v) => formatTons(v, 1),
            calcVariation
        });

        // --- KPI Month vs Trimester (Keep standard logic based on target month) ---
        let triSumFat = 0, triSumPeso = 0, triCount = 0;
        for (let i = 1; i <= 3; i++) {
            const idx = targetIndex - i;
            let mData;
            if (idx >= 0) {
                mData = data.monthly_data_current.find(d => d.month_index === idx);
            } else {
                const prevIdx = 12 + idx;
                mData = data.monthly_data_previous.find(d => d.month_index === prevIdx);
            }
            if (mData) { triSumFat += mData.faturamento; triSumPeso += mData.peso; triCount++; }
        }
        triAvgFat = triCount > 0 ? triSumFat / triCount : 0;
        triAvgPeso = triCount > 0 ? triSumPeso / triCount : 0;

        let currMonthFatForTri, currMonthKgForTri;
        
        if (mesFilter.value === '') {
             // In Year View, we still want the Tri card to make sense (Current Month vs Tri).
             // Let's re-fetch the specific current month data for the Tri calculation.
             const cMonthData = data.monthly_data_current.find(d => d.month_index === targetIndex) || { faturamento: 0, peso: 0 };
             if (data.trend_allowed && data.trend_data && data.trend_data.month_index === targetIndex) {
                 currMonthFatForTri = data.trend_data.faturamento;
                 currMonthKgForTri = data.trend_data.peso;
             } else {
                 currMonthFatForTri = cMonthData.faturamento;
                 currMonthKgForTri = cMonthData.peso;
             }
        } else {
             // In Month View, currFat is already the monthly value
             currMonthFatForTri = currFat;
             currMonthKgForTri = currKg;
        }

        updateKpiCard({
            prefix: 'tri-fat',
            trendVal: currMonthFatForTri,
            prevVal: triAvgFat,
            fmt: (v) => formatCurrency(v),
            calcVariation
        });

        updateKpiCard({
            prefix: 'tri-kg',
            trendVal: currMonthKgForTri,
            prevVal: triAvgPeso,
            fmt: (v) => formatTons(v, 2),
            calcVariation
        });

        const mName = monthNames[targetIndex]?.toUpperCase() || "";
        
        // Update Titles
        updateEl('kpi-title-evo-ano-fat', kpiTitleFat);
        updateEl('kpi-title-evo-ano-kg', kpiTitleKg);
        updateEl('kpi-title-evo-tri-fat', `Tend. FAT ${mName} vs Trim. Ant.`);
        updateEl('kpi-title-evo-tri-kg', `Tend. TON ${mName} vs Trim. Ant.`);

        // --- CHART PREP (Responsive to Mode) ---
        const mainChartTitle = document.getElementById('main-chart-title');
        
        // Determine Bonification Mode
        const isBonifMode = isBonificationMode(getCurrentFilters().p_tipovenda);

        // Data Mapping Helper based on Mode
        const getDataValue = (d) => {
            if (isBonifMode && currentChartMode === 'faturamento') return d.bonificacao;
            return currentChartMode === 'faturamento' ? d.faturamento : Number(d.peso || 0) / 1000;
        };
        
        // Formatters
        const currencyFormatter = (v) => formatChartLabel(v);
        const weightFormatter = (v) => formatChartLabel(v, ' Ton');
        const currentFormatter = currentChartMode === 'faturamento' ? currencyFormatter : weightFormatter;

        if (currentChartMode === 'faturamento') {
            mainChartTitle.textContent = isBonifMode ? "BONIFICADO MENSAL" : "FATURAMENTO MENSAL";
        } else {
            mainChartTitle.textContent = "TONELAGEM MENSAL";
        }

        // --- Real Accumulated KPI UI Update ---
        const realAccumulatedIndicator = document.getElementById('real-accumulated-indicator');
        const realAccumulatedLabel = document.getElementById('real-accumulated-label');
        const realAccumulatedValue = document.getElementById('real-accumulated-value');

        if (realAccumulatedIndicator && realAccumulatedLabel && realAccumulatedValue) {
            // Check if we are showing all months and trend data is active (which implies current year)
            if (mesFilter.value === '' && data.trend_allowed && data.trend_data) {
                realAccumulatedIndicator.classList.remove('hidden');

                if (currentChartMode === 'faturamento') {
                    realAccumulatedLabel.textContent = 'R$ Acumulado';
                    realAccumulatedValue.textContent = formatCurrency(currSumsReal.faturamento);
                } else {
                    realAccumulatedLabel.textContent = 'Ton Acumulado';
                    realAccumulatedValue.textContent = formatTons(currSumsReal.peso, 1);
                }
            } else {
                realAccumulatedIndicator.classList.add('hidden');
            }
        }

        const mapTo12 = (arr) => { 
            const res = new Array(12).fill(0); 
            arr.forEach(d => res[d.month_index] = getDataValue(d)); 
            return res; 
        };
        
        const datasets = [];

        datasets.push({ label: `Ano ${data.previous_year}`, data: mapTo12(previousData), isPrevious: true });
        datasets.push({ label: `Ano ${data.current_year}`, data: mapTo12(currentData), isCurrent: true });

        // Trend Logic (Chart)
        if (data.trend_allowed && data.trend_data) {
            const trendArray = new Array(13).fill(null); // Increased to 13 to separate trend
            // Pad previous datasets to 13
            datasets.forEach(ds => ds.data.push(null));
            
            trendArray[12] = getDataValue(data.trend_data); // Use 13th slot
            
            datasets.push({ 
                label: `Tendência ${monthNames[data.trend_data.month_index]}`, 
                data: trendArray,
                isTrend: true 
            });
        }

        const chartLabels = [...monthNames];
        if (data.trend_allowed) chartLabels.push('Tendência');

        const goals = data.dashboard_goals;
        const goalNotice = document.getElementById('main-goals-notice');
        const posMode = currentChartMode === 'positivacao';
        const singleSupplier = DashboardGoals.commercialGroups(getCurrentFilters().p_fornecedor || []).length <= 1;
        const canShow = !isBonifMode && (!posMode || singleSupplier);
        if (posMode) {
            mainChartTitle.textContent = 'POSITIVAÇÃO MENSAL';
            const series = year => Array.from({length:12}, (_,i) => {
                if (mesFilter.value && Number(mesFilter.value) !== i + 1) return null;
                const actual = Number(year) === Number(data.current_year) ? currentData : previousData;
                return actual.find(r => Number(r.month_index) === i)?.positivacao ?? null;
            });
            datasets.splice(0, datasets.length,
                {label:`Ano ${data.previous_year}`, data:canShow ? series(data.previous_year) : [], isPrevious:true},
                {label:`Ano ${data.current_year}`, data:canShow ? series(data.current_year) : [], isCurrent:true});
            realAccumulatedIndicator?.classList.add('hidden');
        }
        if (canShow) {
            const targets = DashboardGoals.targetDatasets(goals, posMode ? 'POS' : currentChartMode === 'peso' ? 'VOL' : 'FAT', {month:mesFilter.value, divisor:currentChartMode === 'peso' ? 1000 : 1});
            for (const target of targets) { while (target.data.length < chartLabels.length) target.data.push(null); datasets.push(target); }
        }
        if (goalNotice) {
            goalNotice.textContent = goals?.loading ? 'Carregando metas…'
                : goals?.error ? 'Não foi possível carregar as metas. Atualize a página para tentar novamente.'
                : posMode && !singleSupplier ? 'Selecione um grupo de fornecedor para ver a positivação.'
                : isBonifMode ? 'Metas não se aplicam à bonificação.' : '';
            goalNotice.classList.toggle('hidden', !goalNotice.textContent);
        }
        createChart('main-chart', 'bar', posMode ? monthNames : chartLabels, datasets, posMode ? formatInteger : currentFormatter);
        updateTable(currentData, previousData, data.current_year, data.previous_year, data.trend_allowed ? data.trend_data : null);
    }

    function updateKpi(id, value) {
        const el = document.getElementById(id);
        if(!el) return;
        el.textContent = `${formatPercentage(value, 1)}`;
        el.className = `text-2xl font-bold ${value >= 0 ? 'text-green-400' : 'text-red-400'}`;
    }

    function updateKpiCard({ prefix, trendVal, prevVal, fmt, calcVariation }) {
        const evo = calcVariation(trendVal, prevVal);
        
        const elTrend = document.getElementById(`kpi-value-trend-${prefix}`);
        const elPrev = document.getElementById(`kpi-value-prev-${prefix}`);
        const elVar = document.getElementById(`kpi-var-${prefix}`);

        if (elTrend) elTrend.textContent = fmt(trendVal);
        if (elPrev) elPrev.textContent = fmt(prevVal);
        if (elVar) {
            elVar.textContent = `${evo > 0 ? '+' : ''}${formatPercentage(evo, 1)}`;
            elVar.className = `font-bold ${evo >= 0 ? 'text-emerald-400' : 'text-red-400'}`;
        }
    }

    function formatChartLabel(v, suffix = '') {
        if (!v) return '';
        if (v >= 1000000) {
            return formatNumber(v / 1000000, 1) + ' M' + suffix;
        } else if (v >= 1000) {
            return (v / 1000).toFixed(0) + 'K' + suffix;
        }
        return v.toFixed(0) + suffix;
    }
    window.createChart = function createChart(canvasId, type, labels, datasetsData, formatterVal) {
        const container = document.getElementById(canvasId + 'Container');
        if (!container) return;
        container.innerHTML = '';
        const newCanvas = document.createElement('canvas');
        newCanvas.id = canvasId;
        container.appendChild(newCanvas);

        const ctx = newCanvas.getContext('2d');
        const professionalPalette = { current: '#E94356', previous: '#6488B3', trend: '#D9E6FA' };
        const goalPalette = {
            'Meta importada': { color: '#8DE4E1', dash: [8, 4] },
            'Meta estimada': { color: '#C3A9F5', dash: [2, 4] },
        };

        const datasets = datasetsData.map((d, i) => {
            let color = '#94a3b8'; // default
            if (d.isPrevious) color = professionalPalette.previous;
            if (d.isCurrent) color = professionalPalette.current;
            if (d.isTrend) color = professionalPalette.trend;
            const goalStyle = d.type === 'line' && Object.hasOwn(goalPalette, d.label)
                ? goalPalette[d.label] : null;

            return {
                ...d,
                ...(goalStyle ? { borderDash: goalStyle.dash } : {}),
                label: d.label,
                data: d.data,
                backgroundColor: goalStyle?.color || d.backgroundColor || color,
                borderColor: goalStyle?.color || d.borderColor || color,
                borderWidth: d.borderWidth !== undefined ? d.borderWidth : (type === 'line' ? 2 : 0),
                borderSkipped: 'bottom',
                borderRadius: {
                    topLeft: 6,
                    topRight: 6,
                },
                skipNull: true
            };
        });

        if (currentCharts[canvasId]) currentCharts[canvasId].destroy();

        currentCharts[canvasId] = new Chart(ctx, {
            type: type,
            data: { labels, datasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: {
                    padding: { top: 20 }
                },
                plugins: {
                    legend: { labels: { color: '#cbd5e1' } },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                let label = context.dataset.label || '';
                                if (label) {
                                    label += ': ';
                                }
                                if (context.parsed.y !== null) {
                                    label += formatInteger(context.parsed.y);
                                }
                                return label;
                            }
                        }
                    },
                    datalabels: {
                        display: true,
                        anchor: 'end',
                        align: 'top',
                        offset: 4,
                        color: '#cbd5e1',
                        font: { size: 11, weight: 'bold' },
                        formatter: formatterVal || ((v) => formatChartLabel(v))
                    }
                },
                scales: {
                    y: { 
                        grace: '10%',
                        ticks: { color: '#94a3b8' }, 
                        grid: { color: 'rgba(255, 255, 255, 0.05)' },
                        afterFit: (axis) => { axis.width = 150; } // Force Y-axis width to match table first column
                    },
                    x: { 
                        ticks: { color: '#94a3b8' }, 
                        grid: { color: 'rgba(255, 255, 255, 0.05)' } 
                    }
                }
            },
            plugins: [ChartDataLabels]
        });
    }

    window.toggleSummaryTable = function() {
        const table = document.getElementById('monthly-summary-table');
        if (table) {
            table.classList.toggle('collapsed-table');
        }
    };

    function updateTable(currData, prevData, currYear, prevYear, trendData) {
        const tableBody = document.getElementById('monthly-summary-table-body');
        const tableHead = document.querySelector('#monthly-summary-table thead tr');
        tableBody.innerHTML = '';

        const monthInitials = MONTHS_PT_INITIALS;
        let headerHTML = `
            <th class="px-2 py-2 text-left bg-transparent border-b border-white/50 relative">
                <div class="flex items-center gap-2">
                    <span>Indicadores</span>
                    <div id="summary-table-toggle-icon" class="hidden" style="display: none;"></div>
                </div>
            </th>`;
        monthInitials.forEach(m => headerHTML += `<th class="px-2 py-2 text-center bg-transparent border-b border-white/50 font-light text-xs text-gray-300 summary-col-header transition-opacity duration-300 opacity-0">${m}</th>`);
        if (trendData) {
            headerHTML += `<th class="px-2 py-2 text-center bg-transparent border-b border-white/50 text-[#D9E6FA] font-bold text-xs summary-col-header transition-opacity duration-300 opacity-0">Tendência</th>`;
        }
        tableHead.innerHTML = headerHTML;

        // Add cursor-pointer and onclick to the entire row, rather than just the first header cell
        tableHead.className = "cursor-pointer hover:text-gray-300 transition-colors";
        tableHead.onclick = window.toggleSummaryTable;

        const indicators = [
            { name: 'POSITIVAÇÃO', key: 'positivacao', fmt: v => formatInteger(v) },
            { name: 'FATURAMENTO', key: 'faturamento', fmt: v => formatCurrency(v) },
            { name: 'Mix PDV', key: 'mix_pdv', fmt: v => formatNumber(v, 2) },
            { name: 'Ticket Médio', key: 'ticket_medio', fmt: v => formatCurrency(v) },
            { name: 'BONIFICAÇÃO', key: 'bonificacao', fmt: v => formatCurrency(v) },
            { name: '% Perda', key: 'perc_perda', allowNull: true, fmt: v => v !== null ? `${formatPercentage(v, 1)}` : '-' },
            { name: 'DEVOLUÇÃO', key: 'devolucao', isRed: true, fmt: v => formatCurrency(v) },
            { name: '% Devolução', key: 'perc_devolucao', allowNull: true, fmt: v => v !== null ? `${formatPercentage(v, 1)}` : '-' },
            { name: 'TON VENDIDA', key: 'peso', fmt: v => `${formatNumber(Number(v) / 1000, 2)} t` }
        ];

        // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
        let tableHTML = '';

        // ⚡ O(1) Lookup Optimization: Map data by month_index outside the loop
        const currDataByMonth = {};
        for (let i = 0; i < currData.length; i++) {
            currDataByMonth[currData[i].month_index] = currData[i];
        }

        indicators.forEach(ind => {
            tableHTML += `<tr class="table-row">`;
            tableHTML += `<td class="font-bold p-2 text-left">${escapeHtml(ind.name)}</td>`;

            for (let i = 0; i < 12; i++) {
                const d = currDataByMonth[i];
                let val = d ? d[ind.key] : null;
                if (val === undefined) val = null;
                if (val === null && !ind.allowNull) val = 0;

                tableHTML += `<td class="px-2 py-1.5 text-center">`;
                if (ind.isRed) {
                    tableHTML += `<span class="text-red-400">${escapeHtml(ind.fmt(val))}</span>`;
                } else {
                    tableHTML += `${escapeHtml(ind.fmt(val))}`;
                }
                tableHTML += `</td>`;
            }
            if (trendData) {
                 let tVal = trendData[ind.key];
                 if (tVal === undefined) tVal = null;
                 if (tVal === null && !ind.allowNull) tVal = 0;

                 tableHTML += `<td class="px-2 py-1.5 text-center font-bold text-white">`;
                 if (ind.isRed) {
                     tableHTML += `<span class="text-red-400">${escapeHtml(ind.fmt(tVal))}</span>`;
                 } else {
                     tableHTML += `${escapeHtml(ind.fmt(tVal))}`;
                 }
                 tableHTML += `</td>`;
            }
            tableHTML += `</tr>`;
        });
        tableBody.innerHTML = tableHTML;
    }


    let citySelectedFiliais = [];
    let citySelectedCidades = [];
    let citySelectedSupervisores = [];
    let citySelectedVendedores = [];
    let citySelectedFornecedores = [];
    let citySelectedTiposVenda = [];
    let citySelectedSegmentacoes = [];
    let citySelectedRedes = [];
    let citySelectedCategorias = [];

    let cityFilterDebounceTimer;
    let lastCityFiltersStr = "";
    const handleCityFilterChange = () => {
        const filters = {
            p_filial: citySelectedFiliais.length > 0 ? citySelectedFiliais : null,
            p_cidade: citySelectedCidades.length > 0 ? citySelectedCidades : null,
            p_supervisor: citySelectedSupervisores.length > 0 ? citySelectedSupervisores : null,
            p_vendedor: citySelectedVendedores.length > 0 ? citySelectedVendedores : null,
            p_fornecedor: citySelectedFornecedores.length > 0 ? citySelectedFornecedores : null,
            p_tipovenda: citySelectedTiposVenda.length > 0 ? citySelectedTiposVenda : null,
            p_segmentacao: citySelectedSegmentacoes.length > 0 ? citySelectedSegmentacoes : null,
            p_rede: citySelectedRedes.length > 0 ? citySelectedRedes : null,
            p_categoria: citySelectedCategorias.length > 0 ? citySelectedCategorias : null,
            p_ano: cityAnoFilter.value === 'todos' ? null : cityAnoFilter.value,
            p_mes: cityMesFilter.value === '' ? null : cityMesFilter.value
        };
        const currentFiltersStr = JSON.stringify(filters);
        if (currentFiltersStr === lastCityFiltersStr) return;
        lastCityFiltersStr = currentFiltersStr;
        
        clearTimeout(cityFilterDebounceTimer);
        cityFilterDebounceTimer = setTimeout(async () => {
            currentCityPage = 0; 
            window.showDashboardLoading('city-view');
            try { await initCityFilters(); } catch(e) { console.error(e); }
            loadCityView();
        }, 500);
    };

    if (cityAnoFilter) {
        cityAnoFilter.addEventListener('change', handleCityFilterChange);
    }
    const quarterSelect = document.getElementById('city-positivity-quarter');
    if (quarterSelect) {
        const currentMonth = new Date().getMonth();
        const currentQuarter = Math.floor(currentMonth / 3) + 1;
        quarterSelect.value = currentQuarter.toString();
        quarterSelect.addEventListener('change', () => loadCityPositivityTable());
    }
    if (cityMesFilter) cityMesFilter.addEventListener('change', handleCityFilterChange);

    if (cityClearFiltersBtn) {
        cityClearFiltersBtn.addEventListener('click', () => {
             cityAnoFilter.value = 'todos';
             cityAnoFilter.dispatchEvent(new Event('change', { bubbles: true }));
             cityMesFilter.value = '';
             cityMesFilter.dispatchEvent(new Event('change', { bubbles: true }));
             clearArrays(citySelectedFiliais, citySelectedCidades, citySelectedSupervisores, citySelectedVendedores, citySelectedFornecedores, citySelectedTiposVenda, citySelectedSegmentacoes, citySelectedRedes, citySelectedCategorias);
             initCityFilters().then(loadCityView);
        });
    }

    document.addEventListener('click', (e) => {
        const dropdowns = [cityFilialFilterDropdown, cityCidadeFilterDropdown, citySupervisorFilterDropdown, cityVendedorFilterDropdown, cityFornecedorFilterDropdown, cityTipovendaFilterDropdown, citySegmentacaoFilterDropdown, cityRedeFilterDropdown, cityCategoriaFilterDropdown];
        const btns = [cityFilialFilterBtn, cityCidadeFilterBtn, citySupervisorFilterBtn, cityVendedorFilterBtn, cityFornecedorFilterBtn, cityTipovendaFilterBtn, citySegmentacaoFilterBtn, cityRedeFilterBtn, cityCategoriaFilterBtn];
        let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);
        if (anyClosed && !cityView.classList.contains('hidden')) {
            handleCityFilterChange();
        }
    });



    async function initCityFilters() {
        const filters = {
            p_filial: citySelectedFiliais.length > 0 ? citySelectedFiliais : null,
            p_cidade: citySelectedCidades.length > 0 ? citySelectedCidades : null,
            p_supervisor: citySelectedSupervisores.length > 0 ? citySelectedSupervisores : null,
            p_vendedor: citySelectedVendedores.length > 0 ? citySelectedVendedores : null,
            p_fornecedor: citySelectedFornecedores.length > 0 ? citySelectedFornecedores : null,
            p_tipovenda: citySelectedTiposVenda.length > 0 ? citySelectedTiposVenda : null,
            p_rede: citySelectedRedes.length > 0 ? citySelectedRedes : null,
            p_categoria: citySelectedCategorias.length > 0 ? citySelectedCategorias : null,
            p_ano: cityAnoFilter && cityAnoFilter.value !== 'todos' ? cityAnoFilter.value : null,
            p_mes: cityMesFilter && cityMesFilter.value !== '' ? cityMesFilter.value : null
        };
         const { data: filterData, error } = await supabase.rpc('get_dashboard_filters', filters);
         if (error) AppLog.error('Error fetching city filters:', error);
         if (!filterData) return;

         if (filterData.anos && cityAnoFilter) {
             const currentVal = cityAnoFilter.value;
             // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
             cityAnoFilter.innerHTML = generateYearOptionsHtml(filterData.anos);
             if (currentVal && currentVal !== 'todos') cityAnoFilter.value = currentVal;
             else if (filterData.anos.length > 0) cityAnoFilter.value = filterData.anos[0];
             enhanceSelectToCustomDropdown(cityAnoFilter);
         }
         
         if (cityMesFilter && cityMesFilter.options.length <= 1) {
            cityMesFilter.innerHTML = generateMonthOptionsHtml('Todos', '', false);
            enhanceSelectToCustomDropdown(cityMesFilter);
        }

        window.setupDefaultMultiSelect(cityFilialFilterBtn, cityFilialFilterDropdown, cityFilialFilterDropdown, filterData.filiais, citySelectedFiliais);
        window.setupDefaultMultiSelect(cityCidadeFilterBtn, cityCidadeFilterDropdown, cityCidadeFilterList, filterData.cidades, citySelectedCidades, cityCidadeFilterSearch);
        window.setupDefaultMultiSelect(citySupervisorFilterBtn, citySupervisorFilterDropdown, citySupervisorFilterDropdown, filterData.supervisors, citySelectedSupervisores);
        window.setupDefaultMultiSelect(cityVendedorFilterBtn, cityVendedorFilterDropdown, cityVendedorFilterList, filterData.vendedores, citySelectedVendedores, cityVendedorFilterSearch);
        window.setupDefaultMultiSelect(cityFornecedorFilterBtn, cityFornecedorFilterDropdown, cityFornecedorFilterList, filterData.fornecedores, citySelectedFornecedores, cityFornecedorFilterSearch, true);
        window.setupDefaultMultiSelect(cityTipovendaFilterBtn, cityTipovendaFilterDropdown, cityTipovendaFilterDropdown, filterData.tipos_venda, citySelectedTiposVenda);
        window.setupDefaultMultiSelect(cityCategoriaFilterBtn, cityCategoriaFilterDropdown, cityCategoriaFilterList, filterData.categorias || [], citySelectedCategorias, cityCategoriaFilterSearch);

        
        // Fetch Segmentacoes
        let segmentacoes = [];
        try {
            const { data: segData, error: segErr } = await supabase.from('data_clients')
                .select('ramo_atividade')
                .not('ramo_atividade', 'is', null)
                .neq('ramo_atividade', '')
                .neq('ramo_atividade', 'N/D')
                .neq('ramo_atividade', 'N/A');
                
            if (!segErr && segData) {
                const uniqueSegs = new Set(segData.map(d => d.ramo_atividade));
                segmentacoes = Array.from(uniqueSegs).sort();
            }
        } catch (e) {
            console.error("Error fetching segmentacoes", e);
        }
        window.setupDefaultMultiSelect(citySegmentacaoFilterBtn, citySegmentacaoFilterDropdown, citySegmentacaoFilterList, segmentacoes, citySelectedSegmentacoes, citySegmentacaoFilterSearch);

        const redes = ['C/ REDE', 'S/ REDE', ...(filterData.redes || [])];
        window.setupDefaultMultiSelect(cityRedeFilterBtn, cityRedeFilterDropdown, cityRedeFilterList, redes, citySelectedRedes, cityRedeFilterSearch);
    }

    
    // --- Performance - Segmentação ---
    // --- Positivação por Cidades ---
    async function loadCityPositivityTable() {
        const quarterSelect = document.getElementById('city-positivity-quarter');
        const yearSelect = document.getElementById('city-ano-filter');
        const body = document.getElementById('city-positivity-table-body');
        const thMagic = document.getElementById('th-magic-number');
        const thM1 = document.getElementById('th-m1');
        const thM2 = document.getElementById('th-m2');
        const thM3 = document.getElementById('th-m3');

        if (!quarterSelect || !yearSelect || !body) return;

        const quarter = parseInt(quarterSelect.value, 10);
        const year = yearSelect.value || new Date().getFullYear().toString();
        
        if (year === 'todos') {
            body.innerHTML = renderTableEmptyState('7', 'Selecione um ano específico para ver a positivação.', false, 'p-4');
            return;
        }

        // Apply a subtle loading effect instead of replacing the entire content
        body.classList.add('opacity-50', 'pointer-events-none', 'transition-opacity');
        // We do NOT clear innerHTML to prevent the table from "blinking"

        const monthNames = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
        const startMonthIdx = (quarter - 1) * 3;
        
        thM1.textContent = monthNames[startMonthIdx];
        thM2.textContent = monthNames[startMonthIdx + 1];
        thM3.textContent = monthNames[startMonthIdx + 2];

        try {
            const { data, error } = await supabase.rpc('get_city_positivity_table', {
                p_ano: year,
                p_quarter: quarter,
                p_filial: citySelectedFiliais.length > 0 ? citySelectedFiliais : null,
                p_cidade: citySelectedCidades.length > 0 ? citySelectedCidades : null,
                p_supervisor: citySelectedSupervisores.length > 0 ? citySelectedSupervisores : null,
                p_vendedor: citySelectedVendedores.length > 0 ? citySelectedVendedores : null,
                p_fornecedor: citySelectedFornecedores.length > 0 ? citySelectedFornecedores : null,
                p_tipovenda: citySelectedTiposVenda.length > 0 ? citySelectedTiposVenda : null,
                p_segmentacao: citySelectedSegmentacoes.length > 0 ? citySelectedSegmentacoes : null,
            p_rede: citySelectedRedes.length > 0 ? citySelectedRedes : null,
                p_categoria: citySelectedCategorias.length > 0 ? citySelectedCategorias : null
            });

            if (error) {
                AppLog.error('Error fetching city positivity data:', error);
                body.innerHTML = renderTableEmptyState('7', 'Erro ao carregar dados.', true, 'p-4');
                return;
            }

            if (!data || data.length === 0) {
                body.innerHTML = renderTableEmptyState('7', 'Nenhum dado encontrado para o período.', false, 'p-4');
                return;
            }

            let divisor = 700;
            if (data[0] && data[0].magic_number_divisor) {
                 divisor = data[0].magic_number_divisor;
                 thMagic.textContent = `Magic`;
                 thMagic.title = `Divisor: ${divisor}`;
            }

            let totalM1 = 0, totalM2 = 0, totalM3 = 0, totalMagic = 0, totalPop = 0, totalAcm = 0;

            const rowsHtml = data.map(row => {
                totalM1 += row.m1_pos || 0;
                totalM2 += row.m2_pos || 0;
                totalM3 += row.m3_pos || 0;
                totalMagic += row.magic_number || 0;
                totalPop += row.population || 0;
                totalAcm += row.acm || 0;
                
                return `
                    <tr class="hover:bg-white/5 transition-colors group">
                        <td class="px-4 py-2 border-r border-white/10 font-medium text-white">${escapeHtml(row.cidade)}</td>
                        <td class="px-4 py-2 text-center border-r border-white/10 text-slate-300">${(row.population || 0).toLocaleString('pt-BR')}</td>
                        <td class="px-4 py-2 text-center border-r border-white/10 font-medium text-cyan-400">${(row.magic_number || 0).toLocaleString('pt-BR')}</td>
                        <td class="px-4 py-2 text-center border-r border-white/10 text-purple-400">${row.acm || 0}</td>
                        <td class="px-4 py-2 text-center text-slate-300">${row.m1_pos || 0}</td>
                        <td class="px-4 py-2 text-center text-slate-300">${row.m2_pos || 0}</td>
                        <td class="px-4 py-2 text-center text-slate-300">${row.m3_pos || 0}</td>
                    </tr>
                `;
            }).join('');

            const totalHtml = `
                <tr class="bg-[#1c1b22] font-bold text-white">
                    <td class="px-4 py-3 border-r border-white/10 text-left uppercase text-emerald-400">Total:</td>
                    <td class="px-4 py-3 text-center border-r border-white/10 text-emerald-400">${totalPop.toLocaleString('pt-BR')}</td>
                    <td class="px-4 py-3 text-center border-r border-white/10 text-cyan-400">${totalMagic.toLocaleString('pt-BR')}</td>
                    <td class="px-4 py-3 text-center border-r border-white/10 text-purple-400">${totalAcm.toLocaleString('pt-BR')}</td>
                    <td class="px-4 py-3 text-center text-emerald-400">${totalM1.toLocaleString('pt-BR')}</td>
                    <td class="px-4 py-3 text-center text-emerald-400">${totalM2.toLocaleString('pt-BR')}</td>
                    <td class="px-4 py-3 text-center text-emerald-400">${totalM3.toLocaleString('pt-BR')}</td>
                </tr>
            `;

            body.innerHTML = totalHtml + rowsHtml;

        } catch (e) {
            AppLog.error('Exception loading city positivity table:', e);
            body.innerHTML = renderTableEmptyState('7', 'Erro inesperado.', true, 'p-4');
        } finally {
            body.classList.remove('opacity-50', 'pointer-events-none');
        }
    }

    async function loadCitySegmentationTable() {
        const yearSelect = document.getElementById('city-ano-filter');
        const monthSelect = document.getElementById('city-mes-filter');
                const thead = document.getElementById('city-segmentation-table-head');
const body = document.getElementById('city-segmentation-table-body');

        if (!yearSelect || !body) return;

        const year = yearSelect.value || new Date().getFullYear().toString();
        
        if (year === 'todos') {
            body.innerHTML = renderTableEmptyState('14', 'Selecione um ano específico para ver a performance por segmentação.', false, 'p-4');
            return;
        }

        const theadHtml = `
            <tr>
                <th class="px-4 py-3 border-r border-white/10 align-middle text-left">Segmento do PDV</th>
                <th id="th-seg-acumulado" class="px-4 py-3 text-center border-r border-white/10 align-middle" title="Acumulado">${year}</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">J</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">F</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">M</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">A</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">M</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">J</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">J</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">A</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">S</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">O</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">N</th>
                <th class="pl-8 pr-0 py-3 text-center align-middle w-[5%] min-w-[50px]">D</th>
            </tr>
        `;
        if (thead) thead.innerHTML = theadHtml;


        body.classList.add('opacity-50', 'pointer-events-none', 'transition-opacity');

        try {
            const { data, error } = await supabase.rpc('get_city_segmentation_positivity_table', {
                p_ano: year,
                p_mes: monthSelect ? monthSelect.value : null,
                p_filial: citySelectedFiliais.length > 0 ? citySelectedFiliais : null,
                p_cidade: citySelectedCidades.length > 0 ? citySelectedCidades : null,
                p_supervisor: citySelectedSupervisores.length > 0 ? citySelectedSupervisores : null,
                p_vendedor: citySelectedVendedores.length > 0 ? citySelectedVendedores : null,
                p_fornecedor: citySelectedFornecedores.length > 0 ? citySelectedFornecedores : null,
                p_tipovenda: citySelectedTiposVenda.length > 0 ? citySelectedTiposVenda : null,
                p_segmentacao: citySelectedSegmentacoes.length > 0 ? citySelectedSegmentacoes : null,
                p_rede: citySelectedRedes.length > 0 ? citySelectedRedes : null,
                p_categoria: citySelectedCategorias.length > 0 ? citySelectedCategorias : null
            });

            if (error) {
                AppLog.error('Error fetching city segmentation data:', error);
                body.innerHTML = renderTableEmptyState('14', 'Erro ao carregar dados.', true, 'p-4');
                return;
            }

            if (!data || data.length === 0) {
                body.innerHTML = renderTableEmptyState('14', 'Nenhum dado encontrado para o período.', false, 'p-4');
                return;
            }

            let totalAcumulado = 0;
            let totalM = new Array(12).fill(0);

            const rowsHtml = data.map(row => {
                totalAcumulado += row.pos_acumulado || 0;
                for (let i = 1; i <= 12; i++) {
                    totalM[i-1] += row[`m${i}_pos`] || 0;
                }
                
                let monthsHtml = '';
                for (let i = 1; i <= 12; i++) {
                    const val = row[`m${i}_pos`];
                                        monthsHtml += `<td class="px-0 py-2 text-center align-middle w-[5%] min-w-[50px] text-slate-300">${val && val > 0 ? formatInteger(val) : '-'}</td>`;
                }

                return `
                    <tr class="hover:bg-white/5 transition-colors group border-b border-white/5">
                        <td class="px-4 py-2 border-r border-white/10 font-medium text-white">${escapeHtml(row.segmentacao || 'OUTROS')}</td>
                        <td class="px-4 py-2 text-center border-r border-white/10 font-bold text-cyan-400">${formatInteger(row.pos_acumulado || 0)}</td>
                        ${monthsHtml}
                    </tr>
                `;
            }).join('');

            let totalMonthsHtml = '';
            for (let i = 0; i < 12; i++) {
                                totalMonthsHtml += `<td class="px-0 py-3 text-center align-middle w-[5%] min-w-[50px] text-emerald-400">${totalM[i] > 0 ? formatInteger(totalM[i]) : '-'}</td>`;
            }

            const totalHtml = `
                <tr class="bg-[#1c1b22] font-bold text-white">
                    <td class="px-4 py-3 border-r border-white/10 text-left uppercase text-emerald-400">Total:</td>
                    <td class="px-4 py-3 text-center border-r border-white/10 text-cyan-400">${formatInteger(totalAcumulado)}</td>
                    ${totalMonthsHtml}
                </tr>
            `;

            body.innerHTML = totalHtml + rowsHtml;

        } catch (e) {
            AppLog.error('Exception loading city segmentation table:', e);
            body.innerHTML = renderTableEmptyState('14', 'Erro inesperado.', true, 'p-4');
        } finally {
            body.classList.remove('opacity-50', 'pointer-events-none', 'transition-opacity');
        }
    }

    async function loadCityView() {
        window.showDashboardLoading('city-view');

        if (typeof initCityFilters === 'function' && cityAnoFilter && cityAnoFilter.options.length <= 1) {
             await initCityFilters();
        }

        const filters = {
            p_filial: citySelectedFiliais.length > 0 ? citySelectedFiliais : null,
            p_cidade: citySelectedCidades.length > 0 ? citySelectedCidades : null,
            p_supervisor: citySelectedSupervisores.length > 0 ? citySelectedSupervisores : null,
            p_vendedor: citySelectedVendedores.length > 0 ? citySelectedVendedores : null,
            p_fornecedor: citySelectedFornecedores.length > 0 ? citySelectedFornecedores : null,
            p_tipovenda: citySelectedTiposVenda.length > 0 ? citySelectedTiposVenda : null,
            p_segmentacao: citySelectedSegmentacoes.length > 0 ? citySelectedSegmentacoes : null,
            p_rede: citySelectedRedes.length > 0 ? citySelectedRedes : null,
            p_categoria: citySelectedCategorias.length > 0 ? citySelectedCategorias : null,
            p_ano: cityAnoFilter.value === 'todos' ? null : cityAnoFilter.value,
            p_mes: cityMesFilter.value === '' ? null : cityMesFilter.value,
            p_page: currentCityPage,
            p_limit: cityPageSize
        };

        const { data, error } = await supabase.rpc('get_city_view_data', filters);
        
        window.hideDashboardLoading('city-view');

        if(error) { AppLog.error(error); return; }

        totalActiveClients = data.total_active_count || 0;

        // Helper to map array rows to object based on cols
        const mapRows = (dataObj) => {
             if (!dataObj || !dataObj.cols || !dataObj.rows) return dataObj || []; // Fallback for legacy format
             const cols = dataObj.cols;
             return dataObj.rows.map(row => {
                 const obj = {};
                 cols.forEach((col, idx) => {
                     obj[col] = row[idx];
                 });
                 return obj;
             });
        };

        const activeClients = Array.isArray(data.active_clients) ? data.active_clients : mapRows(data.active_clients);
        const cityRanking = data.city_ranking ? (Array.isArray(data.city_ranking) ? data.city_ranking : mapRows(data.city_ranking)) : [];
        const categoryRanking = data.category_ranking ? (Array.isArray(data.category_ranking) ? data.category_ranking : mapRows(data.category_ranking)) : [];
        const totalSaltyPos = data.total_salty_pos || 0;
        
        updateEl('city-total-salty-pos', totalSaltyPos);

        // Refactored to use declarative template literals and innerHTML instead of verbose document.createElement logic.
        // This improves readability, maintainability, and significantly reduces code size while preserving XSS safety via escapeHtml.
        const renderTable = (bodyId, items) => {
            const body = document.getElementById(bodyId);
            if (!body) return;

            if (items && items.length > 0) {
                body.innerHTML = items.map(c => `
                    <tr class="table-row">
                        <td class="p-2">${escapeHtml(c['Código'] || '')}</td>
                        <td class="p-2">${escapeHtml(c.fantasia || c.razaoSocial || '')}</td>
                        ${c.totalFaturamento !== undefined ? `<td class="p-2 text-right text-emerald-400 font-bold">${escapeHtml(formatCurrency(c.totalFaturamento))}</td>` : ''}
                        <td class="p-2">${escapeHtml(c.cidade || '')}</td>
                        <td class="p-2">${escapeHtml(c.bairro || '')}</td>
                        ${c.ultimaCompra ? `<td class="p-2 text-center">${escapeHtml(new Date(c.ultimaCompra).toLocaleDateString('pt-BR'))}</td>` : ''}
                        <td class="p-2">${escapeHtml(c.rca1 || '-')}</td>
                    </tr>
                `).join('');
            } else {
                body.innerHTML = renderTableEmptyState('7', 'Nenhum registro encontrado.', false, 'p-4');
            }
        };

        // Refactored to use declarative template literals and innerHTML instead of verbose document.createElement logic.
        // This improves readability, maintainability, and significantly reduces code size while preserving XSS safety via escapeHtml.
        const renderRankingTable = (bodyId, items) => {
            const body = document.getElementById(bodyId);
            if (!body) return;

            if (items && items.length > 0) {
                body.innerHTML = items.map(c => {
                    const varClass = c['Variação'] > 0 ? 'text-emerald-400' : (c['Variação'] < 0 ? 'text-red-400' : 'text-slate-400');
                    const varArrow = c['Variação'] > 0 ? '▲' : (c['Variação'] < 0 ? '▼' : '-');
                    return `
                        <tr class="table-row">
                            <td class="p-2 font-semibold">${escapeHtml(c['Cidade'] || '')}</td>
                            <td class="p-2 text-right text-cyan-400 font-bold">${escapeHtml(formatPercentage(c['% Share'], 2))}</td>
                            <td class="p-2 text-right font-bold ${varClass}">${varArrow} ${escapeHtml(formatPercentage(Math.abs(c['Variação']), 2))}</td>
                        </tr>
                    `;
                }).join('');
            } else {
                body.innerHTML = renderTableEmptyState('3', 'Nenhum registro encontrado.', false, 'p-4');
            }
        };

        const renderCategoryRankingTable = (bodyId, items) => {
            const body = document.getElementById(bodyId);
            if (!body) return;

            if (items && items.length > 0) {
                body.innerHTML = items.map(c => {
                    const pct = c['% Share Salty'] || 0;
                    return `
                        <tr class="table-row">
                            <td class="p-2 font-semibold">${escapeHtml(c['Categoria'] || '')}</td>
                            <td class="p-2 text-right font-bold">${escapeHtml(c['Positivação'] || 0)}</td>
                            <td class="p-2 w-1/2">
                                <div class="flex items-center justify-end h-full w-full">
                                    <div class="relative w-full h-6 bg-slate-800 rounded-sm overflow-hidden border border-white/5 mr-2">
                                        <div class="absolute top-0 left-0 h-full bg-[#1c84c6] transition-all duration-500" style="width: ${pct}%;"></div>
                                        <div class="absolute inset-0 flex items-center justify-end pr-2 text-xs font-bold text-white drop-shadow-md z-10">
                                            ${escapeHtml(formatPercentage(pct, 1))}
                                        </div>
                                    </div>
                                </div>
                            </td>
                        </tr>
                    `;
                }).join('');
            } else {
                body.innerHTML = renderTableEmptyState('3', 'Nenhum registro encontrado.', false, 'p-4');
            }
        };

        renderTable('city-active-detail-table-body', activeClients);
        renderRankingTable('city-ranking-table-body', cityRanking);
        renderCategoryRankingTable('city-category-ranking-table-body', categoryRanking);

        loadCityPositivityTable();
        loadCitySegmentationTable();


        renderCityPaginationControls();
    }


    let branchSelectedFiliais = [];
    let branchSelectedCidades = [];
    let branchSelectedSupervisores = [];
    let branchSelectedVendedores = [];
    let branchSelectedFornecedores = [];
    let branchSelectedTiposVenda = [];
    let branchSelectedRedes = [];
    let branchSelectedCategorias = [];
    let currentBranchChartMode = 'faturamento';

    // Filter Change Handler
    let branchFilterDebounceTimer;
    let lastBranchFiltersStr = "";
    const handleBranchFilterChange = () => {
        const filters = {
            p_ano: branchAnoFilter.value === 'todos' ? null : branchAnoFilter.value,
            p_mes: branchMesFilter.value === '' ? null : branchMesFilter.value,
            p_filial: branchSelectedFiliais.length > 0 ? branchSelectedFiliais : null,
            p_cidade: branchSelectedCidades.length > 0 ? branchSelectedCidades : null,
            p_supervisor: branchSelectedSupervisores.length > 0 ? branchSelectedSupervisores : null,
            p_vendedor: branchSelectedVendedores.length > 0 ? branchSelectedVendedores : null,
            p_fornecedor: branchSelectedFornecedores.length > 0 ? branchSelectedFornecedores : null,
            p_tipovenda: branchSelectedTiposVenda.length > 0 ? branchSelectedTiposVenda : null,
            p_rede: branchSelectedRedes.length > 0 ? branchSelectedRedes : null,
            p_categoria: branchSelectedCategorias.length > 0 ? branchSelectedCategorias : null
        };
        const currentFiltersStr = JSON.stringify(filters);
        if (currentFiltersStr === lastBranchFiltersStr) return;
        lastBranchFiltersStr = currentFiltersStr;
        
        clearTimeout(branchFilterDebounceTimer);
        branchFilterDebounceTimer = setTimeout(loadBranchView, 500);
    };

    if (branchAnoFilter) branchAnoFilter.addEventListener('change', handleBranchFilterChange);
    if (branchMesFilter) branchMesFilter.addEventListener('change', handleBranchFilterChange);
    if (branchCalendarBtn) branchCalendarBtn.addEventListener('click', openCalendar);
    if (branchChartToggleBtn) {
        branchChartToggleBtn.addEventListener('click', () => {
            currentBranchChartMode = currentBranchChartMode === 'faturamento' ? 'peso' : 'faturamento';
            loadBranchView();
        });
    }

    document.addEventListener('click', (e) => {
        const dropdowns = [branchFilialFilterDropdown, branchCidadeFilterDropdown, branchSupervisorFilterDropdown, branchVendedorFilterDropdown, branchFornecedorFilterDropdown, branchTipovendaFilterDropdown, branchRedeFilterDropdown, branchCategoriaFilterDropdown];
        const btns = [branchFilialFilterBtn, branchCidadeFilterBtn, branchSupervisorFilterBtn, branchVendedorFilterBtn, branchFornecedorFilterBtn, branchTipovendaFilterBtn, branchRedeFilterBtn, branchCategoriaFilterBtn];
        let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);
        if (anyClosed && !branchView.classList.contains('hidden')) {
            handleBranchFilterChange();
        }
    });
    
    branchClearFiltersBtn?.addEventListener('click', () => {
         branchAnoFilter.value = 'todos';
         branchAnoFilter.dispatchEvent(new Event('change', { bubbles: true }));
         branchMesFilter.value = '';
         branchMesFilter.dispatchEvent(new Event('change', { bubbles: true }));
         clearArrays(branchSelectedFiliais, branchSelectedCidades, branchSelectedSupervisores, branchSelectedVendedores, branchSelectedFornecedores, branchSelectedTiposVenda, branchSelectedRedes, branchSelectedCategorias); // // Reset but re-init will likely pick first 2
         // Re-init filters to update UI
         initBranchFilters().then(loadBranchView);
    });


    async function initBranchFilters() {
        const filters = {
            p_ano: null,
            p_mes: null,
            p_filial: [],
            p_cidade: [],
            p_supervisor: [],
            p_vendedor: [],
            p_fornecedor: [],
            p_tipovenda: [],
            p_rede: [],
            p_categoria: []
        };
         const { data: filterData, error } = await supabase.rpc('get_dashboard_filters', filters);
         if (error) AppLog.error('Error fetching branch filters:', error);
         if (!filterData) return;

         // Years
         const currentFilters = getCurrentFilters();
                if (filterData.anos) {
             const currentVal = branchAnoFilter.value;
             // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
             branchAnoFilter.innerHTML = generateYearOptionsHtml(filterData.anos);
             // Preserve selection or default to current year
             if (currentVal && currentVal !== 'todos') branchAnoFilter.value = currentVal;
             else if (filterData.anos.length > 0) branchAnoFilter.value = filterData.anos[0];
             enhanceSelectToCustomDropdown(branchAnoFilter);
         }
         
         // Months
         if (branchMesFilter.options.length <= 1) {
            branchMesFilter.innerHTML = generateMonthOptionsHtml('Todos', '', false);
            enhanceSelectToCustomDropdown(branchMesFilter);
        }

        // Multi Selects
        setupBranchFilialSelect(branchFilialFilterBtn, branchFilialFilterDropdown, branchFilialFilterDropdown, filterData.filiais, branchSelectedFiliais);
        window.setupDefaultMultiSelect(branchCidadeFilterBtn, branchCidadeFilterDropdown, branchCidadeFilterList, filterData.cidades, branchSelectedCidades, branchCidadeFilterSearch);
        window.setupDefaultMultiSelect(branchSupervisorFilterBtn, branchSupervisorFilterDropdown, branchSupervisorFilterDropdown, filterData.supervisors, branchSelectedSupervisores);
        window.setupDefaultMultiSelect(branchVendedorFilterBtn, branchVendedorFilterDropdown, branchVendedorFilterList, filterData.vendedores, branchSelectedVendedores, branchVendedorFilterSearch);
        window.setupDefaultMultiSelect(branchFornecedorFilterBtn, branchFornecedorFilterDropdown, branchFornecedorFilterList, filterData.fornecedores, branchSelectedFornecedores, branchFornecedorFilterSearch, true);
        window.setupDefaultMultiSelect(branchTipovendaFilterBtn, branchTipovendaFilterDropdown, branchTipovendaFilterDropdown, filterData.tipos_venda, branchSelectedTiposVenda);
        window.setupDefaultMultiSelect(branchCategoriaFilterBtn, branchCategoriaFilterDropdown, branchCategoriaFilterList, filterData.categorias || [], branchSelectedCategorias, branchCategoriaFilterSearch);

        const redes = ['C/ REDE', 'S/ REDE', ...(filterData.redes || [])];
        window.setupDefaultMultiSelect(branchRedeFilterBtn, branchRedeFilterDropdown, branchRedeFilterList, redes, branchSelectedRedes, branchRedeFilterSearch);
    }
    
    // Specific setup for Branch Filter to enforce 2 selections
    function setupBranchFilialSelect(btn, dropdown, container, items, selectedArray) {
        // If nothing selected, default to first 2
        if (selectedArray.length === 0 && items && items.length > 0) {
            selectedArray.push(String(items[0]));
            if(items.length > 1) selectedArray.push(String(items[1]));
        }

        btn.onclick = (e) => {
        e.stopPropagation();
        const isHidden = dropdown.classList.contains('hidden');
        // Close all dropdowns
        closeAllDropdowns();
        // Restore this one if it was hidden
        if (isHidden) {
            dropdown.classList.remove('hidden');
        }
    };
        
        const selectedSet = new Set(selectedArray);

        // ⚡ Bolt Optimization: Attach event listener to container once (Event Delegation)
        container.onclick = (e) => {
            const div = e.target.closest('.filter-item-row');
            if (!div) return;
            e.stopPropagation();
            const checkbox = div.querySelector('input');
            if (!checkbox) return;
            const val = div.getAttribute('data-value');

            // Toggle logic
            if (e.target !== checkbox) checkbox.checked = !checkbox.checked;

            if (checkbox.checked) {
                if (!selectedSet.has(val)) {
                    selectedSet.add(val);
                    selectedArray.push(val);
                    // Enforce max 2: remove first added
                    if (selectedArray.length > 2) {
                        const removed = selectedArray.shift();
                        selectedSet.delete(removed);
                    }
                }
            } else {
                if (selectedSet.has(val)) {
                    selectedSet.delete(val);
                    const idx = selectedArray.indexOf(val);
                    if (idx > -1) selectedArray.splice(idx, 1);
                }
            }

            renderItems(); // Re-render to update checks visually (e.g. if one was auto-removed)
            updateBtnLabel();
        };

        const renderItems = () => {
            // ⚡ Bolt Optimization: Use template strings instead of multiple document.createElement calls
            container.innerHTML = (items || []).map(item => {
                const val = String(item);
                const isSelected = selectedSet.has(val);
                return `
                    <div class="flex items-center p-2 hover:bg-white/10 cursor-pointer rounded filter-item-row" data-value="${escapeHtml(val)}">
                        <input type="checkbox" value="${escapeHtml(val)}" class="w-4 h-4 text-teal-600 bg-gray-700 border-gray-600 rounded focus:ring-teal-500 focus:ring-2" ${isSelected ? 'checked' : ''}>
                        <label class="ml-2 text-sm text-slate-200 cursor-pointer flex-1">${escapeHtml(val)}</label>
                    </div>
                `;
            }).join('');

            // ⚡ Bolt Optimization: Use event delegation instead of attaching N listeners inside the loop
            // Event delegation is set up once outside renderItems

            if (!items || items.length === 0) container.innerHTML = '<div class="p-2 text-sm text-slate-500 text-center">Nenhum item encontrado</div>';
        };
        
        const updateBtnLabel = () => {
            const span = btn.querySelector('span');
            if (selectedArray.length === 0) span.textContent = 'Selecione 2';
            else span.textContent = `${selectedArray.length} selecionadas`;
        };
        
        renderItems();
        updateBtnLabel();
    }



    async function loadBranchView() {
        window.showDashboardLoading('branch-view');

        // Populate Dropdowns if needed
        if (branchAnoFilter.options.length <= 1) {
            await initBranchFilters(); 
        }

        // Prepare Filters for RPC
        const selectedYear = branchAnoFilter.value === 'todos' ? null : branchAnoFilter.value;
        const selectedMonth = branchMesFilter.value === '' ? null : branchMesFilter.value;

        const filters = {
            p_ano: selectedYear,
            p_mes: selectedMonth,
            p_filial: branchSelectedFiliais.length > 0 ? branchSelectedFiliais : null,
            p_cidade: branchSelectedCidades.length > 0 ? branchSelectedCidades : null,
            p_supervisor: branchSelectedSupervisores.length > 0 ? branchSelectedSupervisores : null,
            p_vendedor: branchSelectedVendedores.length > 0 ? branchSelectedVendedores : null,
            p_fornecedor: branchSelectedFornecedores.length > 0 ? branchSelectedFornecedores : null,
            p_tipovenda: branchSelectedTiposVenda.length > 0 ? branchSelectedTiposVenda : null,
            p_rede: branchSelectedRedes.length > 0 ? branchSelectedRedes : null,
            p_categoria: branchSelectedCategorias.length > 0 ? branchSelectedCategorias : null
        };

        // Aggregated Fetch (Fast Response)
        const cacheKey = generateCacheKey('branch_data', filters);
        let branchDataMap = null;

        try {
            const cachedEntry = await getFromCache(cacheKey);
            if (cachedEntry && cachedEntry.data) {
                AppLog.log('Serving Branch View from Cache');
                branchDataMap = cachedEntry.data;
            } else {
                const { data, error } = await supabase.rpc('get_branch_comparison_data', filters);
                if (!error && data) {
                    branchDataMap = data;
                    saveToCache(cacheKey, data);
                } else {
                    AppLog.error('Erro ao carregar filiais:', error);
                }
            }
        } catch (e) {
            AppLog.error("Erro geral no fetch de filiais:", e);
        }
        
        window.hideDashboardLoading('branch-view');
        if (branchDataMap) {
            renderBranchDashboard(branchDataMap, selectedYear, selectedMonth);
        }
    }

    function renderBranchDashboard(branchDataMap, selectedYear, selectedMonth) {
         const now = new Date();
         const branches = Object.keys(branchDataMap).sort();
         const kpiBranches = {}; 
         const chartBranches = {};
         const monthNames = MONTHS_PT;

         // Determine Bonification Mode
         const isBonifMode = isBonificationMode(branchSelectedTiposVenda);

         // Title Logic
         const chartTitleEl = document.getElementById('branch-chart-title');
         if (chartTitleEl) {
             if (currentBranchChartMode === 'faturamento') {
                 chartTitleEl.textContent = isBonifMode ? "COMPARATIVO POR FILIAL - BONIFICADO" : "COMPARATIVO POR FILIAL - FATURAMENTO";
             } else {
                 chartTitleEl.textContent = "COMPARATIVO POR FILIAL - TONELAGEM";
             }
         }

         // Process Data from RPC Results
         branches.forEach(b => {
             const data = branchDataMap[b];
             let monthlyData = data.monthly_data_current || [];
             
             // If month is selected, filter data
             if (selectedMonth !== null && selectedMonth !== undefined && selectedMonth !== '') {
                 const monthIdx = parseInt(selectedMonth);
                 monthlyData = monthlyData.filter(d => d.month_index === monthIdx);
             }

             // Chart Data: Map to 12 months array
             const chartArr = new Array(12).fill(0);
             monthlyData.forEach(d => {
                 // d has month_index (0-11)
                 if (d.month_index >= 0 && d.month_index < 12) {
                     if (currentBranchChartMode === 'faturamento') {
                         chartArr[d.month_index] = isBonifMode ? d.bonificacao : d.faturamento;
                     } else {
                         chartArr[d.month_index] = d.peso;
                     }
                 }
             });
             chartBranches[b] = chartArr;

             // KPI Data
             let kpiFat = 0;
             let kpiKg = 0;

             if (!selectedYear || selectedYear === 'todos') {
                 // "Todos" -> Current Month (of Current Year)
                 // If month is NOT selected via filter (default view)
                 const targetMonthIdx = now.getMonth();
                 const mData = monthlyData.find(d => d.month_index === targetMonthIdx);
                 if (mData) {
                     kpiFat = mData.faturamento || 0;
                     kpiKg = mData.peso || 0;
                 }
             } else {
                 // Specific Year -> Sum of returned monthly data
                 // If month is selected, monthlyData is already filtered, so this sums just that month
                 monthlyData.forEach(d => {
                     kpiFat += (d.faturamento || 0);
                     kpiKg += (d.peso || 0);
                 });
             }
             
             kpiBranches[b] = { faturamento: kpiFat, peso: kpiKg };
         });

         // --- KPI Rendering ---
         // Ensure we display consistent order as fetched/selected
         const b1 = branches[0] || 'N/A';
         const b2 = branches[1] || 'N/A';
         
         const val1Fat = kpiBranches[b1]?.faturamento || 0;
         const val2Fat = kpiBranches[b2]?.faturamento || 0;
         const val1Kg = kpiBranches[b1]?.peso || 0;
         const val2Kg = kpiBranches[b2]?.peso || 0;

         updateEl('branch-name-1', b1);
         updateEl('branch-name-2', b2);
         updateEl('branch-val-1-fat', formatCurrency(val1Fat));
         updateEl('branch-val-2-fat', formatCurrency(val2Fat));
         
         // Variations Logic
         // Share of Total (Val / Total)
         
         const calcShare = (val, total) => {
             if (total > 0) return (val / total) * 100;
             return 0;
         };
         
         const totalFat = val1Fat + val2Fat;
         const share1Fat = calcShare(val1Fat, totalFat);
         const share2Fat = calcShare(val2Fat, totalFat);

         const elVar1Fat = document.getElementById('branch-var-1-fat');
         if(elVar1Fat) {
             elVar1Fat.textContent = `${formatPercentage(share1Fat, 1)}`;
             elVar1Fat.className = `text-sm font-bold mt-1 ${share1Fat >= 50 ? 'text-emerald-400' : 'text-red-400'}`;
         }
         const elVar2Fat = document.getElementById('branch-var-2-fat');
         if(elVar2Fat) {
             elVar2Fat.textContent = `${formatPercentage(share2Fat, 1)}`;
             elVar2Fat.className = `text-sm font-bold mt-1 ${share2Fat >= 50 ? 'text-emerald-400' : 'text-red-400'}`;
         }


         updateEl('branch-name-1-kg', b1);
         updateEl('branch-name-2-kg', b2);
         updateEl('branch-val-1-kg', formatTons(val1Kg, 1));
         updateEl('branch-val-2-kg', formatTons(val2Kg, 1));

         const totalKg = val1Kg + val2Kg;
         const share1Kg = calcShare(val1Kg, totalKg);
         const share2Kg = calcShare(val2Kg, totalKg);

         const elVar1Kg = document.getElementById('branch-var-1-kg');
         if(elVar1Kg) {
             elVar1Kg.textContent = `${formatPercentage(share1Kg, 1)}`;
             elVar1Kg.className = `text-sm font-bold mt-1 ${share1Kg >= 50 ? 'text-emerald-400' : 'text-red-400'}`;
         }
         const elVar2Kg = document.getElementById('branch-var-2-kg');
         if(elVar2Kg) {
             elVar2Kg.textContent = `${formatPercentage(share2Kg, 1)}`;
             elVar2Kg.className = `text-sm font-bold mt-1 ${share2Kg >= 50 ? 'text-emerald-400' : 'text-red-400'}`;
         }
         
         // Update Title Context
         let kpiContext;
         if (!selectedYear || selectedYear === 'todos') {
             kpiContext = `Mês Atual (${now.toLocaleDateString('pt-BR', { month: 'long' })})`;
         } else {
             if (selectedMonth !== null && selectedMonth !== undefined && selectedMonth !== '') {
                 kpiContext = `${monthNames[parseInt(selectedMonth)]} ${selectedYear}`;
             } else {
                 kpiContext = `Ano ${selectedYear}`;
             }
         }
         updateEl('branch-kpi-title-fat', `Faturamento (${kpiContext})`);
         updateEl('branch-kpi-title-kg', `Tonelagem (${kpiContext})`);

         updateEl('branch-total-kpi-title-fat', `Faturamento Total (${kpiContext})`);
         updateEl('branch-total-kpi-title-kg', `Tonelagem Total (${kpiContext})`);

         updateEl('branch-total-fat-val', formatCurrency(totalFat));
         updateEl('branch-total-kg-val', formatTons(totalKg, 1));


         // --- Chart Rendering ---
         const datasets = [];
         const colors = ['#E94356', '#6488B3', '#6BBFCB', '#B79AE9'];
         const trendColors = ['#F8B5BE', '#C5D8F2', '#B4ECEE', '#E0D3FF'];

         branches.forEach((b, idx) => {
             datasets.push({
                 label: b,
                 data: chartBranches[b] || new Array(12).fill(0),
                 backgroundColor: colors[idx % colors.length],
                 borderColor: colors[idx % colors.length],
                 borderWidth: 1
             });
         });
         
         const chartYear = (!selectedYear || selectedYear === 'todos') ? now.getFullYear() : parseInt(selectedYear);
         
         // Check if ANY branch has trend data available
         const hasTrendData = branches.some(b => {
             const bData = branchDataMap[b];
             return bData && bData.trend_allowed && bData.trend_data;
         });
         
         if (hasTrendData) {
             branches.forEach((b, idx) => {
                 const bData = branchDataMap[b];
                 if (bData && bData.trend_allowed && bData.trend_data) {
                     const tVal = currentBranchChartMode === 'faturamento' ? (bData.trend_data.faturamento || 0) : (bData.trend_data.peso || 0);
                     if (datasets[idx]) datasets[idx].data.push(tVal);
                 } else {
                     if (datasets[idx]) datasets[idx].data.push(0);
                 }
                 
                 // Update colors to highlight trend
                 const baseColor = colors[idx % colors.length];
                 const trendColor = trendColors[idx % trendColors.length];
                 
                 // Create array of colors: 12 months + 1 trend
                 const bgColors = new Array(12).fill(baseColor);
                 bgColors.push(trendColor);
                 
                 datasets[idx].backgroundColor = bgColors;
                 datasets[idx].borderColor = bgColors;
             });
             
             const labels = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez", "Tendência"];
             const fmt = currentBranchChartMode === 'faturamento' 
                ? (v) => formatChartLabel(v)
                : (v) => formatChartLabel(v, ' Ton');
             createChart('branch-chart', 'bar', labels, datasets, fmt);
         } else {
             const labels = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
             const fmt = currentBranchChartMode === 'faturamento' 
                ? (v) => formatChartLabel(v)
                : (v) => formatChartLabel(v, ' Ton');
             createChart('branch-chart', 'bar', labels, datasets, fmt);
         }
    }

    function renderCityPaginationControls() {
        const container = document.getElementById('city-pagination-container');
        const totalPages = Math.ceil(totalActiveClients / cityPageSize);
        const startItem = (currentCityPage * cityPageSize) + 1;
        const endItem = Math.min((currentCityPage + 1) * cityPageSize, totalActiveClients);

        // ⚡ Bolt Optimization: Replace multiple document.createElement calls with innerHTML for pagination controls
        container.innerHTML = `
            <div class="flex justify-between items-center mt-4 px-4 text-sm text-slate-400">
                <div>Mostrando ${totalActiveClients > 0 ? startItem : 0} a ${endItem} de ${totalActiveClients}</div>
                <div class="flex gap-2 items-center">
                    <button id="city-prev-btn" class="px-3 py-1 bg-slate-700 rounded hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed"
                        ${currentCityPage === 0 ? 'disabled title="Primeira página"' : ''}>Anterior</button>
                    <span>${currentCityPage + 1} / ${totalPages || 1}</span>
                    <button id="city-next-btn" class="px-3 py-1 bg-slate-700 rounded hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed"
                        ${currentCityPage >= totalPages - 1 ? 'disabled title="Última página"' : ''}>Próxima</button>
                </div>
            </div>
        `;

        // Attach event listeners to the newly created buttons
        const prevBtn = document.getElementById('city-prev-btn');
        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                if (currentCityPage > 0) { currentCityPage--; loadCityView(); }
            });
        }

        const nextBtn = document.getElementById('city-next-btn');
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                if (currentCityPage < totalPages - 1) { currentCityPage++; loadCityView(); }
            });
        }
    }

    // --- Calendar Logic ---
    function renderCalendar() {
        if (!calendarModalContent) return;

        const now = new Date();
        let year = now.getFullYear();
        let month = now.getMonth();
        
        // Respect Filters if selected
        if (anoFilter && anoFilter.value !== 'todos') {
            year = parseInt(anoFilter.value);
            // If year selected but month is "Todos", default to January for that year
            // Unless it's current year, then maybe current month?
            if (mesFilter && mesFilter.value === '') {
                 if (year !== now.getFullYear()) {
                     month = 0;
                 }
            }
        }
        
        if (mesFilter && mesFilter.value !== '') {
            month = parseInt(mesFilter.value);
        }

        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        
        const daysInMonth = lastDay.getDate();
        const startingDay = firstDay.getDay(); // 0 = Sunday

        const monthNames = MONTHS_PT;

        let html = `<div class="mb-2 font-bold text-slate-300 text-center">${escapeHtml(monthNames[month])} ${escapeHtml(year)}</div>`;
        html += `<div class="grid grid-cols-7 gap-1 text-center">`;
        
        const weekDays = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
        weekDays.forEach(day => html += `<div class="w-8 h-8 flex items-center justify-center text-xs font-bold text-slate-500 cursor-default">${escapeHtml(day)}</div>`);

        // Empty cells for starting day
        for (let i = 0; i < startingDay; i++) {
            html += `<div></div>`;
        }

        // Days
        for (let day = 1; day <= daysInMonth; day++) {
            const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const isHoliday = holidays.includes(dateStr);
            const isToday = (day === now.getDate() && month === now.getMonth() && year === now.getFullYear());
            const isLastSalesDay = (dateStr === lastSalesDate);
            
            let classes = 'calendar-day w-8 h-8 flex items-center justify-center rounded cursor-pointer text-xs transition-colors';

            if (isHoliday) {
                classes += ' bg-red-600 text-white font-bold hover:bg-red-700';
            } else {
                classes += ' text-slate-300 hover:bg-white/10';
            }

            if (isToday) classes += ' ring-1 ring-inset ring-cyan-500';
            if (isLastSalesDay) classes += ' border-2 border-emerald-500 bg-emerald-500/20 text-emerald-400 font-bold';
            
            html += `<div class="${classes}" data-date="${escapeHtml(dateStr)}" title="${isLastSalesDay ? 'Última Venda' : ''}">${escapeHtml(day)}</div>`;
        }
        
        html += `</div>`;
        
        // Legend
        html += `
            <div class="mt-4 flex flex-col gap-2 text-xs text-slate-400">
                <div class="flex items-center gap-2">
                    <div class="w-3 h-3 bg-red-600 rounded"></div>
                    <span>Feriado</span>
                </div>
                <div class="flex items-center gap-2">
                    <div class="w-3 h-3 border-2 border-emerald-500 bg-emerald-500/20 rounded"></div>
                    <span>Última Venda (Base Tendência)</span>
                </div>
                <div class="flex items-center gap-2">
                    <div class="w-3 h-3 border border-cyan-500 rounded"></div>
                    <span>Data Atual (Hoje)</span>
                </div>
            </div>
        `;

        calendarModalContent.innerHTML = html;

        // Add Click Listeners
        calendarModalContent.querySelectorAll('.calendar-day[data-date]').forEach(el => {
            el.addEventListener('click', async () => {
                AppLog.log("Calendar day clicked:", el.getAttribute('data-date'));
                
                if (window.userRole !== 'adm') {
                    AppLog.warn("User role not adm:", window.userRole);
                    window.showToast('error', "Apenas administradores podem alterar feriados.");
                    return;
                }
                
                const date = el.getAttribute('data-date');
                const isSelected = el.classList.contains('selected');
                const [y, m, d] = date.split('-');
                const formattedDate = `${d}/${m}/${y}`;
                
                const confirmMsg = isSelected 
                    ? `Você deseja remover o feriado de ${formattedDate}?` 
                    : `Você deseja selecionar ${formattedDate} como feriado?`;

                if (!confirm(confirmMsg)) return;

                // Optimistic UI Update
                el.classList.toggle('selected');
                
                // Call RPC
                const { data: result, error } = await supabase.rpc('toggle_holiday', { p_date: date });
                if (error) {
                    AppLog.error("Error toggling holiday:", error);
                    el.classList.toggle('selected'); // Revert
                    window.showToast('error', "Erro ao alterar feriado: " + error.message);
                } else {
                    AppLog.log("Holiday toggled successfully.");
                    
                    // Update local holidays array
                    if (isSelected) {
                        holidays = holidays.filter(h => h !== date);
                    } else {
                        holidays.push(date);
                    }

                    // Reload Data to update trend
                    // Force refresh to bypass cache and get updated trend/holiday data
                    loadMainDashboardData(true);
                }
            });
        });
    }
 

        let selectedComparisonSupervisors = [];
        let selectedComparisonSellers = [];
        let selectedComparisonSuppliers = [];
        let selectedComparisonProducts = [];
        let selectedComparisonTiposVenda = [];
        let selectedComparisonRedes = [];
        let selectedComparisonFiliais = [];
    let selectedComparisonCities = [];
        let selectedComparisonCategorias = [];
        let useTendencyComparison = false;
        let comparisonChartType = 'weekly';
        let comparisonMonthlyMetric = 'faturamento';

        let comparisonFilterDebounceTimer;
        let lastComparisonFiltersStr = "";
        const handleComparisonFilterChange = () => {
            let pFornecedorValue = selectedComparisonSuppliers.length > 0 ? selectedComparisonSuppliers : null;
            
            // Apply "Pasta" filter logic on top of existing fornecedor if 'ambas' is not selected
            // "Pasta" is conceptually a macro-fornecedor. 
            if (comparisonPastaFilter && comparisonPastaFilter.value !== 'ambas') {
                const pastaSuppliers = comparisonPastaFilter.value === 'ELMA' ? ['707', '708', '752'] : ['1119'];
                if (!pFornecedorValue) {
                    pFornecedorValue = [...pastaSuppliers];
                } else {
                    const combined = new Set([...pFornecedorValue, ...pastaSuppliers]);
                    pFornecedorValue = Array.from(combined);
                }
            }

            const filters = {
                p_filial: selectedComparisonFiliais.length > 0 ? selectedComparisonFiliais : null,
                p_cidade: selectedComparisonCities.length > 0 ? selectedComparisonCities : null,
                p_supervisor: selectedComparisonSupervisors.length > 0 ? selectedComparisonSupervisors : null,
                p_vendedor: selectedComparisonSellers.length > 0 ? selectedComparisonSellers : null,
                p_fornecedor: pFornecedorValue,
                p_produto: selectedComparisonProducts.length > 0 ? selectedComparisonProducts : null,
                p_tipovenda: selectedComparisonTiposVenda.length > 0 ? selectedComparisonTiposVenda : null,
                p_rede: selectedComparisonRedes.length > 0 ? selectedComparisonRedes : null,
                p_categoria: selectedComparisonCategorias.length > 0 ? selectedComparisonCategorias : null,
                p_ano: comparisonAnoFilter.value,
                p_mes: comparisonMesFilter.value
            };
            const currentFiltersStr = JSON.stringify(filters);
            if (currentFiltersStr === lastComparisonFiltersStr) return;
            lastComparisonFiltersStr = currentFiltersStr;
            
            clearTimeout(comparisonFilterDebounceTimer);
            comparisonFilterDebounceTimer = setTimeout(() => {
                loadComparisonView();
            }, 500);
        };

        if (comparisonAnoFilter) comparisonAnoFilter.addEventListener('change', handleComparisonFilterChange);
        if (comparisonMesFilter) comparisonMesFilter.addEventListener('change', handleComparisonFilterChange);


        if (comparisonPastaFilter) comparisonPastaFilter.addEventListener('change', handleComparisonFilterChange);


        if (comparisonTendencyToggle) {
            comparisonTendencyToggle.addEventListener('click', () => {
                useTendencyComparison = !useTendencyComparison;
                comparisonTendencyToggle.textContent = useTendencyComparison ? 'Ver Dados Reais' : 'Calcular Tendência';
                comparisonTendencyToggle.classList.toggle('bg-orange-600');
                comparisonTendencyToggle.classList.toggle('hover:bg-orange-500');
                comparisonTendencyToggle.classList.toggle('bg-purple-600');
                comparisonTendencyToggle.classList.toggle('hover:bg-purple-500');
                loadComparisonView(); // Re-render
            });
        }

        if (toggleWeeklyBtn) {
            toggleWeeklyBtn.addEventListener('click', () => {
                comparisonChartType = 'weekly';
                toggleWeeklyBtn.classList.add('active');
                toggleMonthlyBtn.classList.remove('active');
                document.getElementById('comparison-monthly-metric-container').classList.add('hidden');
                loadComparisonView(); // Re-render charts
            });
        }

        if (toggleMonthlyBtn) {
            toggleMonthlyBtn.addEventListener('click', () => {
                comparisonChartType = 'monthly';
                toggleMonthlyBtn.classList.add('active');
                toggleWeeklyBtn.classList.remove('active');
                loadComparisonView(); // Re-render charts
            });
        }

        if (toggleMonthlyFatBtn && toggleMonthlyClientsBtn) {
            toggleMonthlyFatBtn.addEventListener('click', () => {
                comparisonMonthlyMetric = 'faturamento';
                toggleMonthlyFatBtn.classList.add('active');
                toggleMonthlyClientsBtn.classList.remove('active');
                loadComparisonView();
            });

            toggleMonthlyClientsBtn.addEventListener('click', () => {
                comparisonMonthlyMetric = 'clientes';
                toggleMonthlyClientsBtn.classList.add('active');
                toggleMonthlyFatBtn.classList.remove('active');
                loadComparisonView();
            });
        }

        if (clearComparisonFiltersBtn) {
            clearComparisonFiltersBtn.addEventListener('click', async () => {
                await fetchLastSalesDate();
                if (lastSalesDate) {
                    const lastDate = new Date(lastSalesDate + 'T12:00:00');
                    comparisonAnoFilter.value = String(lastDate.getFullYear());
                    comparisonAnoFilter.dispatchEvent(new Event('change', { bubbles: true }));
                    comparisonMesFilter.value = String(lastDate.getMonth());
                    comparisonMesFilter.dispatchEvent(new Event('change', { bubbles: true }));
                } else {
                    const now = new Date();
                    comparisonAnoFilter.value = String(now.getFullYear());
                    comparisonAnoFilter.dispatchEvent(new Event('change', { bubbles: true }));
                    comparisonMesFilter.value = String(now.getMonth());
                    comparisonMesFilter.dispatchEvent(new Event('change', { bubbles: true }));
                }

                selectedComparisonSupervisors = [];
                selectedComparisonSellers = [];
                selectedComparisonSuppliers = [];
                selectedComparisonProducts = [];
                selectedComparisonTiposVenda = [];
                selectedComparisonRedes = [];
                selectedComparisonCategorias = [];
                selectedComparisonCities = [];
                selectedComparisonFiliais = [];
                if (comparisonPastaFilter) comparisonPastaFilter.value = 'ambas';

                initComparisonFilters().then(loadComparisonView);
            });
        }

        document.addEventListener('click', (e) => {
            const dropdowns = [comparisonFilialFilterDropdown, comparisonSupervisorFilterDropdown, comparisonVendedorFilterDropdown, comparisonSupplierFilterDropdown, comparisonProductFilterDropdown, comparisonTipoVendaFilterDropdown, comparisonRedeFilterDropdown, comparisonCityFilterDropdown, comparisonCategoriaFilterDropdown];
            const btns = [comparisonFilialFilterBtn, comparisonSupervisorFilterBtn, comparisonVendedorFilterBtn, comparisonSupplierFilterBtn, comparisonProductFilterBtn, comparisonTipoVendaFilterBtn, comparisonRedeFilterBtn, comparisonCityFilterBtn, comparisonCategoriaFilterBtn];
            let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);

            if (anyClosed) {
                handleComparisonFilterChange();
            }
        });

        async function initComparisonFilters() {
            const filters = {
                p_ano: null,
                p_mes: null,
                p_filial: [],
                p_cidade: [],
                p_supervisor: [],
                p_vendedor: [],
                p_fornecedor: [],
                p_tipovenda: [],
                p_rede: [],
                p_categoria: []
            };
            const { data: filterData, error } = await supabase.rpc('get_dashboard_filters', filters);
            if (error) AppLog.error('Error fetching comparison filters:', error);
            if (!filterData) return;

            if (filterData.anos && comparisonAnoFilter) {
                const currentVal = comparisonAnoFilter.value;
                // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
                comparisonAnoFilter.innerHTML = generateYearOptionsHtml(filterData.anos, '', '');
                await fetchLastSalesDate();
                if (currentVal && currentVal !== 'todos' && currentVal !== '') {
                    comparisonAnoFilter.value = currentVal;
                } else if (lastSalesDate) {
                    const lastDate = new Date(lastSalesDate + 'T12:00:00');
                    comparisonAnoFilter.value = String(lastDate.getFullYear());
                    comparisonAnoFilter.dispatchEvent(new Event('change', { bubbles: true }));
                } else if (filterData.anos.length > 0) {
                    comparisonAnoFilter.value = filterData.anos[0];
                }
                enhanceSelectToCustomDropdown(comparisonAnoFilter);
            }

            if (comparisonMesFilter && comparisonMesFilter.options.length <= 1) {
                // Get the current value BEFORE we wipe the options
                const currentMesVal = comparisonMesFilter.value;

                comparisonMesFilter.innerHTML = generateMonthOptionsHtml('', '', false);

                // If there's an active valid selected month (not empty), keep it
                // Otherwise, default to the last sales date month
                if (currentMesVal && currentMesVal !== '') {
                    comparisonMesFilter.value = currentMesVal;
                } else {
                    if (lastSalesDate) {
                        const lastDate = new Date(lastSalesDate + 'T12:00:00');
                        comparisonMesFilter.value = String(lastDate.getMonth());
                    } else {
                        const now = new Date();
                        comparisonMesFilter.value = String(now.getMonth());
                    }
                    comparisonMesFilter.dispatchEvent(new Event('change', { bubbles: true }));
                }
                enhanceSelectToCustomDropdown(comparisonMesFilter);
            }

                        if (comparisonPastaFilter) enhanceSelectToCustomDropdown(comparisonPastaFilter);

            try {
        // Helper
                const getList = (id) => document.getElementById(id);
                
                // Filiais
                window.setupDefaultMultiSelect(comparisonFilialFilterBtn, comparisonFilialFilterDropdown, comparisonFilialFilterDropdown, filterData.filiais, selectedComparisonFiliais);

                // Supervisors
                const supList = getList('comparison-supervisor-filter-list') || comparisonSupervisorFilterDropdown;
                window.setupDefaultMultiSelect(comparisonSupervisorFilterBtn, comparisonSupervisorFilterDropdown, supList, filterData.supervisors, selectedComparisonSupervisors);
                
                // Vendedores
                const vendList = getList('comparison-vendedor-filter-list') || comparisonVendedorFilterDropdown;
                window.setupDefaultMultiSelect(comparisonVendedorFilterBtn, comparisonVendedorFilterDropdown, vendList, filterData.vendedores, selectedComparisonSellers);
                
                // Suppliers
                const suppList = getList('comparison-supplier-filter-list') || comparisonSupplierFilterDropdown;
                window.setupDefaultMultiSelect(comparisonSupplierFilterBtn, comparisonSupplierFilterDropdown, suppList, filterData.fornecedores, selectedComparisonSuppliers, null, true);
                
                // Tipos Venda
                const tipoList = getList('comparison-tipo-venda-filter-list') || comparisonTipoVendaFilterDropdown;
                window.setupDefaultMultiSelect(comparisonTipoVendaFilterBtn, comparisonTipoVendaFilterDropdown, tipoList, filterData.tipos_venda, selectedComparisonTiposVenda);

                // Products (Using same structure as boxes if available, assuming filterData.produtos is present or empty)
                const prodList = getList('comparison-product-list') || comparisonProductFilterDropdown;
                const prodSearch = document.getElementById('comparison-product-search-input');
                window.setupDefaultMultiSelect(comparisonProductFilterBtn, comparisonProductFilterDropdown, prodList, filterData.produtos || [], selectedComparisonProducts, prodSearch, true);

                // Cities (Multi Select)
                window.setupDefaultMultiSelect(comparisonCityFilterBtn, comparisonCityFilterDropdown, comparisonCityFilterList, filterData.cidades || [], selectedComparisonCities, comparisonCityFilterSearch);

                // Categories
                const catList = getList('comparison-categoria-filter-list') || comparisonCategoriaFilterDropdown;
                const catSearch = document.getElementById('comparison-categoria-filter-search');
                window.setupDefaultMultiSelect(comparisonCategoriaFilterBtn, comparisonCategoriaFilterDropdown, catList, filterData.categorias || [], selectedComparisonCategorias, catSearch);

                // Redes
                const redes = ['C/ REDE', 'S/ REDE', ...(filterData.redes || [])];
                const redeList = getList('comparison-rede-filter-list') || comparisonRedeFilterDropdown;
                window.setupDefaultMultiSelect(comparisonRedeFilterBtn, comparisonRedeFilterDropdown, redeList, redes, selectedComparisonRedes, document.getElementById('comparison-rede-filter-search'));

            } catch (e) {
                AppLog.error('Error setting up comparison filters:', e);
            }
        }


        // --- JBP Filters Initialization ---
        async function initJbpFilters() {
            try {
                if (!jbpAnoFilter) return;

                const clientesArray = jbpPanelEntities.filter(e => e.type === "cliente").map(e => e.id);
                const redesArray = jbpPanelEntities.filter(e => e.type === "rede").map(e => e.id);

                // Load global years first using fast get_dashboard_filters_optimized
                const { data: globalFilters, error: globalErr } = await supabase.rpc("get_dashboard_filters_optimized", { p_ano: null, p_mes: null });
                if (!globalErr && globalFilters && globalFilters.anos) {
                    const currentFilters = getCurrentFilters();
                    jbpAnoFilter.innerHTML = generateYearOptionsHtml(globalFilters.anos);
                    jbpAnoFilter.value = currentFilters.p_ano || new Date().getFullYear().toString();
                }

                const reqFilters = {
                    p_ano: null,
                    p_filial: [],
                    p_cidade: [],
                    p_fornecedor: [],
                    p_rede: [],
                    p_categoria: [],
                    p_clientes: clientesArray.length > 0 ? clientesArray : null,
                    p_redes_adicionadas: redesArray.length > 0 ? redesArray : null
                };

                const { data: filterData, error } = await supabase.rpc("get_jbp_dashboard_filters", reqFilters);
                if (error) throw error;
                if (!filterData) return;

                const currentFilters = getCurrentFilters();
                
                jbpMesFilter.innerHTML = generateMonthOptionsHtml("Todos", "todos", true);
                jbpMesFilter.value = currentFilters.p_mes || "todos";

                jbpSelectedFiliais = currentFilters.p_filial || [];
                jbpSelectedCidades = currentFilters.p_cidade || [];
                jbpSelectedFornecedores = currentFilters.p_fornecedor || [];
                jbpSelectedRedes = currentFilters.p_rede || [];
                jbpSelectedCategorias = currentFilters.p_categoria || [];
                jbpSelectedProdutos = currentFilters.p_produto || [];
                jbpSelectedInovacoes = []; // New array

                window.setupMultiSelect(jbpFilialFilterBtn, jbpFilialFilterDropdown, jbpFilialFilterDropdown, filterData.filiais || [], jbpSelectedFiliais, () => {});
                const jbpCidadeFilterList = document.getElementById("jbp-cidade-filter-list");
                if(jbpCidadeFilterList) window.setupMultiSelect(jbpCidadeFilterBtn, jbpCidadeFilterDropdown, jbpCidadeFilterList, filterData.cidades || [], jbpSelectedCidades, () => {}, false, document.getElementById("jbp-cidade-search"));
                const jbpFornecedorFilterList = document.getElementById("jbp-fornecedor-filter-list");
                if(jbpFornecedorFilterList) window.setupMultiSelect(jbpFornecedorFilterBtn, jbpFornecedorFilterDropdown, jbpFornecedorFilterList, filterData.fornecedores || [], jbpSelectedFornecedores, () => {}, true, document.getElementById("jbp-fornecedor-search"));
                window.setupMultiSelect(jbpRedeFilterBtn, jbpRedeFilterDropdown, jbpRedeFilterDropdown, filterData.redes || [], jbpSelectedRedes, () => {}, false, null);
                window.setupMultiSelect(jbpCategoriaFilterBtn, jbpCategoriaFilterDropdown, jbpCategoriaFilterDropdown, filterData.categorias || [], jbpSelectedCategorias, () => {}, false, null);

                if(jbpProdutoFilterList) window.setupMultiSelect(jbpProdutoFilterBtn, jbpProdutoFilterDropdown, jbpProdutoFilterList, filterData.produtos || [], jbpSelectedProdutos, () => {}, true, document.getElementById("jbp-produto-search"));

                // Load Inovações Categories for JBP
                try {
                    const { data: inovacData } = await supabase.from('data_innovations').select('inovacoes').order('inovacoes', { ascending: true });
                    if (inovacData) {
                        const uniqueInovacoes = [...new Set(inovacData.map(i => i.inovacoes).filter(i => i))];
                        window.setupMultiSelect(jbpInovacoesFilterBtn, jbpInovacoesFilterDropdown, jbpInovacoesFilterDropdown, uniqueInovacoes, jbpSelectedInovacoes, () => {}, false, null);
                    }
                } catch (e) {
                    AppLog.error("Error loading inovacoes categories for JBP", e);
                }


            } catch (e) {
                AppLog.error("Error initializing JBP filters:", e);
            }
        }

        async function loadJbpView() {
            window.showDashboardLoading("jbp-view");

            updateJbpFiltersDisabledState();

            if (typeof initJbpFilters === "function" && (!jbpFilialFilterDropdown.children.length || jbpFilialFilterDropdown.children.length === 0)) {
                await initJbpFilters();
                window.showDashboardLoading("jbp-view");
            }

            renderJbpPanel();
            window.hideDashboardLoading("jbp-view");
        }

        document.addEventListener('click', (e) => {
            const dropdowns = [jbpFilialFilterDropdown, jbpCidadeFilterDropdown, jbpFornecedorFilterDropdown, jbpCategoriaFilterDropdown, jbpRedeFilterDropdown, jbpProdutoFilterDropdown, jbpInovacoesFilterDropdown];
            const btns = [jbpFilialFilterBtn, jbpCidadeFilterBtn, jbpFornecedorFilterBtn, jbpCategoriaFilterBtn, jbpRedeFilterBtn, jbpProdutoFilterBtn, jbpInovacoesFilterBtn];
            let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);

            // Close client search results if clicked outside
            if (jbpClienteSearchResults && !jbpClienteSearchResults.classList.contains('hidden') && !jbpClienteSearchResults.contains(e.target) && !jbpClienteSearch.contains(e.target)) {
                jbpClienteSearchResults.classList.add('hidden');
            }

            const jbpView = document.getElementById('jbp-view');
            if (anyClosed && jbpView && !jbpView.classList.contains('hidden')) {
                handleJbpFilterChange();
            }
        });

        let jbpFilterDebounceTimer;
        let lastJbpFiltersDbStr = "";
        let lastJbpMesVal = "";

        const handleJbpFilterChange = async () => {
            const clientesArray = jbpPanelEntities.filter(e => e.type === "cliente").map(e => e.id);
            const redesArray = jbpPanelEntities.filter(e => e.type === "rede").map(e => e.id);

            const currentDbFiltersStr = JSON.stringify({
                ano: jbpAnoFilter?.value,
                filiais: jbpSelectedFiliais,
                cidades: jbpSelectedCidades,
                fornecedores: jbpSelectedFornecedores,
                categorias: jbpSelectedCategorias,
                redes: jbpSelectedRedes,
                clientes_painel: clientesArray,
                redes_painel: redesArray
            });

            const currentMesVal = jbpMesFilter?.value || "todos";

            const dbChanged = currentDbFiltersStr !== lastJbpFiltersDbStr;
            const mesChanged = currentMesVal !== lastJbpMesVal;

            if (!dbChanged && !mesChanged) return;

            lastJbpFiltersDbStr = currentDbFiltersStr;
            lastJbpMesVal = currentMesVal;

            clearTimeout(jbpFilterDebounceTimer);
            jbpFilterDebounceTimer = setTimeout(async () => {
                window.showDashboardLoading("jbp-view");
                try {
                    // 1. Reload dynamic filters (cascading behavior)
                    const reqFilters = {
                        p_ano: jbpAnoFilter?.value === "todos" ? null : jbpAnoFilter?.value,
                        p_filial: jbpSelectedFiliais,
                        p_cidade: jbpSelectedCidades,
                        p_fornecedor: jbpSelectedFornecedores,
                        p_rede: jbpSelectedRedes,
                        p_categoria: jbpSelectedCategorias,
                        p_clientes: clientesArray.length > 0 ? clientesArray : null,
                        p_redes_adicionadas: redesArray.length > 0 ? redesArray : null
                    };
                    
                    const { data: filterData, error } = await supabase.rpc("get_jbp_dashboard_filters", reqFilters);
                    if (!error && filterData) {
                        const jbpCidadeFilterList = document.getElementById("jbp-cidade-filter-list");
                        const jbpFornecedorFilterList = document.getElementById("jbp-fornecedor-filter-list");
                        const jbpProdutoFilterList = document.getElementById("jbp-produto-filter-list");
                        
                        window.setupMultiSelect(jbpFilialFilterBtn, jbpFilialFilterDropdown, jbpFilialFilterDropdown, filterData.filiais || [], jbpSelectedFiliais, () => {});
                        if(jbpCidadeFilterList) window.setupMultiSelect(jbpCidadeFilterBtn, jbpCidadeFilterDropdown, jbpCidadeFilterList, filterData.cidades || [], jbpSelectedCidades, () => {}, false, document.getElementById("jbp-cidade-search"));
                        if(jbpFornecedorFilterList) window.setupMultiSelect(jbpFornecedorFilterBtn, jbpFornecedorFilterDropdown, jbpFornecedorFilterList, filterData.fornecedores || [], jbpSelectedFornecedores, () => {}, true, document.getElementById("jbp-fornecedor-search"));
                        window.setupMultiSelect(jbpRedeFilterBtn, jbpRedeFilterDropdown, jbpRedeFilterDropdown, filterData.redes || [], jbpSelectedRedes, () => {}, false, null);
                        window.setupMultiSelect(jbpCategoriaFilterBtn, jbpCategoriaFilterDropdown, jbpCategoriaFilterDropdown, filterData.categorias || [], jbpSelectedCategorias, () => {}, false, null);
                        if(jbpProdutoFilterList) window.setupMultiSelect(jbpProdutoFilterBtn, jbpProdutoFilterDropdown, jbpProdutoFilterList, filterData.produtos || [], jbpSelectedProdutos, () => {}, true, document.getElementById("jbp-produto-search"));
                    }
                } catch (e) {
                    AppLog.error("Error updating cascading JBP filters", e);
                }

                if (jbpPanelEntities.length > 0) {
                    if (dbChanged) {
                        await refreshJbpData();
                    } else if (mesChanged) {
                        renderJbpMiniCharts();
                    }
                }
                window.hideDashboardLoading("jbp-view");
            }, 300);
        };



        if (jbpAnoFilter) jbpAnoFilter.addEventListener("change", handleJbpFilterChange);
        if (jbpMesFilter) jbpMesFilter.addEventListener("change", handleJbpFilterChange);

        if (jbpClienteSearch) {
            jbpClienteSearch.addEventListener("input", debounce(async (e) => {
                const term = e.target.value.trim().toLowerCase();
                if(!jbpClienteSearchResults) return;
                jbpClienteSearchResults.innerHTML = "";
                if (term.length < 3) {
                    jbpClienteSearchResults.classList.add("hidden");
                    return;
                }

                try {
                    const params = {
                        p_search: term,
                        p_filial: jbpSelectedFiliais.length > 0 ? jbpSelectedFiliais : null,
                        p_cidade: jbpSelectedCidades.length > 0 ? jbpSelectedCidades : null,
                        p_supervisor: null,
                        p_vendedor: null,
                        p_rede: jbpSelectedRedes.length > 0 ? jbpSelectedRedes : null,
                        p_pesquisador: null
                    };

                    const { data, error } = await supabase.rpc("search_loja_perfeita_clients", params); 
                    if (error) throw error;

                    if (data && data.length > 0) {
                        jbpClienteSearchResults.innerHTML = data.map(c => `
                            <div class="p-2 hover:bg-white/10 cursor-pointer border-b border-white/5 text-sm" data-cod="${c.codigo_cliente}" data-nome="${escapeHtml(c.razaosocial)}">
                                <div class="font-bold text-slate-200">${escapeHtml(c.razaosocial)}</div>
                                <div class="text-xs text-slate-400">Cod: ${c.codigo_cliente} | CNPJ: ${c.cnpj || "N/I"} | ${escapeHtml(c.cidade)}</div>
                            </div>
                        `).join("");
                        jbpClienteSearchResults.classList.remove("hidden");

                        jbpClienteSearchResults.querySelectorAll("div[data-cod]").forEach(div => {
                            div.addEventListener("click", () => {
                                const cod = div.getAttribute("data-cod");
                                const nome = div.getAttribute("data-nome");
                                addJbpEntity("cliente", cod, nome);
                                jbpClienteSearch.value = "";
                                jbpClienteSearchResults.classList.add("hidden");
                            });
                        });
                    } else {
                        jbpClienteSearchResults.innerHTML = "<div class=\"p-2 text-sm text-slate-400\">Nenhum cliente encontrado.</div>";
                        jbpClienteSearchResults.classList.remove("hidden");
                    }
                } catch (err) {
                    AppLog.error("Error searching clients:", err);
                }
            }, 300));
        }

        if (jbpAddBtn) {
            jbpAddBtn.addEventListener("click", () => {
                if (jbpSelectedRedes.length > 0) {
                    jbpSelectedRedes.forEach(rede => {
                         addJbpEntity("rede", rede, rede);
                    });
                    clearArrays(jbpSelectedRedes);
                    jbpRedeFilterBtn.innerHTML = "<span class=\"truncate\">Todas as Redes</span><svg aria-hidden=\"true\" class=\"w-4 h-4 ml-2 text-orange-400 pointer-events-none\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 9l-7 7-7-7\"></path></svg>";
                    uncheckAllCheckboxes(jbpRedeFilterDropdown);
                } else {
                    window.showToast("Nenhuma Rede selecionada ou Cliente pesquisado.", "warning");
                }
            });
        }

        if (jbpClearFiltersBtn) {
            jbpClearFiltersBtn.addEventListener("click", () => {
                clearArrays(jbpSelectedFiliais, jbpSelectedCidades, jbpSelectedFornecedores, jbpSelectedRedes, jbpSelectedCategorias, jbpSelectedProdutos, jbpSelectedInovacoes);

                lastJbpFiltersDbStr = "";
                lastJbpMesVal = "";

                uncheckAllCheckboxes(jbpFilialFilterDropdown);
                const jbpCidadeFilterList = document.getElementById("jbp-cidade-filter-list");
                if(jbpCidadeFilterList) uncheckAllCheckboxes(jbpCidadeFilterList);
                const jbpFornecedorFilterList = document.getElementById("jbp-fornecedor-filter-list");
                if(jbpFornecedorFilterList) uncheckAllCheckboxes(jbpFornecedorFilterList);
                const jbpProdutoFilterListElem = document.getElementById("jbp-produto-filter-list");
                if(jbpProdutoFilterListElem) uncheckAllCheckboxes(jbpProdutoFilterListElem);
                uncheckAllCheckboxes(jbpRedeFilterDropdown);
                uncheckAllCheckboxes(jbpCategoriaFilterDropdown);
                uncheckAllCheckboxes(jbpInovacoesFilterDropdown);

                jbpFilialFilterBtn.innerHTML = "<span class=\"truncate\">Todas</span><svg aria-hidden=\"true\" class=\"w-4 h-4 ml-2 text-slate-400 pointer-events-none\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 9l-7 7-7-7\"></path></svg>";
                jbpCidadeFilterBtn.innerHTML = "<span class=\"truncate\">Todas</span><svg aria-hidden=\"true\" class=\"w-4 h-4 ml-2 text-slate-400 pointer-events-none\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 9l-7 7-7-7\"></path></svg>";
                jbpFornecedorFilterBtn.innerHTML = "<span class=\"truncate\">Todos</span><svg aria-hidden=\"true\" class=\"w-4 h-4 ml-2 text-slate-400 pointer-events-none\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 9l-7 7-7-7\"></path></svg>";
                jbpCategoriaFilterBtn.innerHTML = "<span class=\"truncate\">Todas</span><svg aria-hidden=\"true\" class=\"w-4 h-4 ml-2 text-slate-400 pointer-events-none\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 9l-7 7-7-7\"></path></svg>";
                jbpProdutoFilterBtn.innerHTML = "<span class=\"truncate\">Todos</span><svg aria-hidden=\"true\" class=\"w-4 h-4 ml-2 text-slate-400 pointer-events-none\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 9l-7 7-7-7\"></path></svg>";
                jbpInovacoesFilterBtn.innerHTML = "<span class=\"truncate\">Todas</span><svg aria-hidden=\"true\" class=\"w-4 h-4 ml-2 text-slate-400 pointer-events-none\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 9l-7 7-7-7\"></path></svg>";

                jbpAnoFilter.value = new Date().getFullYear().toString();
                jbpMesFilter.value = "todos";
                if(jbpPanelEntities.length > 0) refreshJbpData();
            });
        }

        if (jbpClearPanelBtn) {
            jbpClearPanelBtn.addEventListener("click", () => {
                clearArrays(jbpPanelEntities, jbpPanelData);
                updateJbpFiltersDisabledState();
                handleJbpFilterChange();
                renderJbpPanel();
            });
        }

        // Event listeners for mini charts dropdowns
        if (jbpMiniChart1Select) jbpMiniChart1Select.addEventListener('change', renderJbpMiniCharts);
        if (jbpMiniChart2Select) jbpMiniChart2Select.addEventListener('change', renderJbpMiniCharts);

        // Custom fast tooltip logic
        const initCustomTooltip = (container) => {
            if (!container || !jbpCustomTooltip) return;
            
            container.addEventListener('mousemove', (e) => {
                const target = e.target.closest('.jbp-mini-bar');
                if (target) {
                    const text = target.getAttribute('data-tooltip');
                    if (text) {
                        jbpCustomTooltip.innerHTML = text;
                        jbpCustomTooltip.style.display = 'block';
                        
                        // Calculate position
                        let left = e.clientX + 15;
                        let top = e.clientY + 15;
                        
                        // Adjust if it goes off screen
                        const rect = jbpCustomTooltip.getBoundingClientRect();
                        if (left + rect.width > window.innerWidth) {
                            left = e.clientX - rect.width - 15;
                        }
                        if (top + rect.height > window.innerHeight) {
                            top = e.clientY - rect.height - 15;
                        }
                        
                        jbpCustomTooltip.style.left = `${left}px`;
                        jbpCustomTooltip.style.top = `${top}px`;
                        jbpCustomTooltip.style.opacity = '1';
                    }
                } else {
                    jbpCustomTooltip.style.opacity = '0';
                    setTimeout(() => {
                        if (jbpCustomTooltip.style.opacity === '0') {
                            jbpCustomTooltip.style.display = 'none';
                        }
                    }, 150);
                }
            });

            container.addEventListener('mouseleave', () => {
                jbpCustomTooltip.style.opacity = '0';
                setTimeout(() => {
                    if (jbpCustomTooltip.style.opacity === '0') {
                        jbpCustomTooltip.style.display = 'none';
                    }
                }, 150);
            });
        };

        initCustomTooltip(jbpMiniChart1Container);
        initCustomTooltip(jbpMiniChart2Container);

        
        if (jbpChartIndicatorSelect) {
            jbpChartIndicatorSelect.addEventListener("change", () => {
                renderJbpChart();
            });
        }


        function updateJbpFiltersDisabledState() {
            const btns = [
                jbpFilialFilterBtn, jbpCidadeFilterBtn, jbpFornecedorFilterBtn, 
                jbpCategoriaFilterBtn, jbpProdutoFilterBtn, jbpInovacoesFilterBtn
            ]; // Removed jbpRedeFilterBtn so it's always enabled
            const hasEntities = jbpPanelEntities.length > 0;
            
            btns.forEach(btn => {
                if (btn) {
                    if (!hasEntities) {
                        btn.classList.add('opacity-50', 'pointer-events-none');
                        // Also clear their visual text if disabled
                        btn.innerHTML = "<span class=\"truncate\">Aguardando...</span><svg aria-hidden=\"true\" class=\"w-4 h-4 ml-2 text-slate-400 pointer-events-none\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 9l-7 7-7-7\"></path></svg>";
                    } else {
                        btn.classList.remove('opacity-50', 'pointer-events-none');
                    }
                }
            });
        }

        function addJbpEntity(type, id, name) {
            if (!jbpPanelEntities.find(e => e.type === type && e.id === id)) {
                jbpPanelEntities.push({ type, id, name });
                updateJbpFiltersDisabledState();
                handleJbpFilterChange(); // Update cascading filters based on new entity
                refreshJbpData();
            } else {
                window.showToast(`${type === "cliente" ? "Cliente" : "Rede"} já adicionado ao painel.`, "info");
            }
        }

        function removeJbpEntity(type, id) {
            jbpPanelEntities = jbpPanelEntities.filter(e => !(e.type === type && e.id === id));
            updateJbpFiltersDisabledState();
            if (jbpPanelEntities.length === 0) {
                jbpPanelData = [];
                renderJbpPanel();
            } else {
                refreshJbpData();
            }
            handleJbpFilterChange(); // Update cascading filters based on removed entity
        }

        async function refreshJbpData() {
            if (jbpPanelEntities.length === 0) {
                jbpPanelData = [];
                renderJbpPanel();
                return;
            }

            window.showDashboardLoading("jbp-view");
            try {
                const clientesArray = jbpPanelEntities.filter(e => e.type === "cliente").map(e => e.id);
                const redesArray = jbpPanelEntities.filter(e => e.type === "rede").map(e => e.id);

                const params = {
                    p_filial: jbpSelectedFiliais.length > 0 ? jbpSelectedFiliais : null,
                    p_cidade: jbpSelectedCidades.length > 0 ? jbpSelectedCidades : null,
                    p_fornecedor: jbpSelectedFornecedores.length > 0 ? jbpSelectedFornecedores : null,
                    p_produto: jbpSelectedProdutos.length > 0 ? jbpSelectedProdutos : null,
                    p_categoria: jbpSelectedCategorias.length > 0 ? jbpSelectedCategorias : null,
                    p_categoria_inovacao: jbpSelectedInovacoes.length > 0 ? jbpSelectedInovacoes[0] : null,
                    p_ano: jbpAnoFilter.value,
                    p_clientes: clientesArray.length > 0 ? clientesArray : null,
                    p_redes_adicionadas: redesArray.length > 0 ? redesArray : null
                };

                
                const { data: responseData, error } = await supabase.rpc("get_jbp_data", params);
                if (error) throw error;

                if (responseData && responseData.data) {
                    jbpPanelData = responseData.data || [];
                    jbpTrendInfo = {
                        allowed: responseData.trend_allowed,
                        factor: responseData.trend_factor,
                        month_index: responseData.trend_month_index
                    };
                } else {
                    // Fallback to older RPC format if it hasn't updated yet
                    jbpPanelData = responseData || [];
                    jbpTrendInfo = { allowed: false, factor: 1, month_index: 11 };
                }

                renderJbpPanel();

            } catch (error) {
                AppLog.error("Error refreshing JBP data:", error);
                window.showToast("Erro ao atualizar dados do painel.", "error");
            } finally {
                window.hideDashboardLoading("jbp-view");
            }
        }

        function renderJbpPanel() {
            if(!jbpSelectedClientsContainer) return;
            jbpSelectedClientsContainer.innerHTML = jbpPanelEntities.map(e => `
                <span class="inline-flex items-center px-2 py-1 rounded text-xs font-medium bg-orange-500/20 text-orange-200 border border-orange-500/30">
                    ${e.type === "rede" ? "<svg class=\"w-3 h-3 mr-1\" fill=\"none\" stroke=\"currentColor\" viewBox=\"0 0 24 24\"><path stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2-2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1v1H9V7zm5 0h1v1h-1V7zm-5 4h1v1H9v-1zm5 0h1v1h-1v-1zm-5 4h1v1H9v-1zm5 0h1v1h-1v-1z\"></path></svg>" : ""}
                    ${escapeHtml(e.name)}
                    <button type="button" class="ml-1.5 text-orange-400 hover:text-orange-200 focus:outline-none" onclick="removeJbpEntity('${e.type}', '${e.id}')">
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                    </button>
                </span>
            `).join("");

            if (jbpPanelEntities.length === 0) {
                jbpEmptyState.classList.remove("hidden");
                jbpContentArea.classList.add("hidden");
                jbpContentArea.style.display = ""; // <--- FIX HERE: Reset display so it truly hides
            } else {
                jbpEmptyState.classList.add("hidden");
                jbpContentArea.classList.remove("hidden");
                jbpContentArea.style.display = "flex";
                renderJbpChart();
                renderJbpMiniCharts();
                renderJbpTable();
            }
        }

        function renderJbpChart() {
            const ctx = document.getElementById("jbpMainChart");
            if (!ctx) return;
            
            const indicator = jbpChartIndicatorSelect.value;
            const indicatorLabel = jbpChartIndicatorSelect.options[jbpChartIndicatorSelect.selectedIndex].text;

            const redesSelecionadas = jbpPanelEntities.filter(e => e.type === "rede");
            const clientesSelecionados = jbpPanelEntities.filter(e => e.type === "cliente");

            let suffix = "";
            if (redesSelecionadas.length === 1 && clientesSelecionados.length === 0) {
                suffix = ` - ${redesSelecionadas[0].name}`;
            }

            jbpChartTitleIndicator.textContent = indicatorLabel + suffix;


            const baseYear = parseInt(jbpAnoFilter.value) || new Date().getFullYear();
            const prevYear = baseYear - 1;

            const months = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
            const currData = new Array(12).fill(0);
            const prevData = new Array(12).fill(0);
            
            // Initialize 0 for the first 12 months
            for(let i=0; i<12; i++) {
                currData[i] = 0;
                prevData[i] = 0;
            }

            jbpPanelData.forEach(row => {
                if (row.ano === baseYear && row.mes >= 1 && row.mes <= 12) {
                    currData[row.mes - 1] += (row[indicator] || 0);
                } else if (row.ano === prevYear && row.mes >= 1 && row.mes <= 12) {
                    prevData[row.mes - 1] += (row[indicator] || 0);
                }
            });
            
            // Calculate Total Ano Anterior
            const sumPrev = prevData.reduce((a, b) => a + b, 0);
            const totalPrev = sumPrev;
            
            // Tendencia Ano Atual
            const currentYear = new Date().getFullYear();
            let sumCurr = 0;
            let tendenciaCurr = 0;
            
            if (baseYear === currentYear) {
                // Apply trend logic
                for(let i=0; i<12; i++) {
                    if (jbpTrendInfo && jbpTrendInfo.allowed && i === jbpTrendInfo.month_index) {
                        sumCurr += currData[i] * jbpTrendInfo.factor;
                    } else {
                        sumCurr += currData[i];
                    }
                }
                const monthsPassed = jbpTrendInfo && jbpTrendInfo.allowed ? jbpTrendInfo.month_index + 1 : (currData.filter(v => v > 0).length || 1);
                const mediaCurr = sumCurr / monthsPassed;
                tendenciaCurr = mediaCurr * 12; // Project this average for the full year
            } else {
                // Past year: just calculate total tendency (which is just the sum of the full year)
                sumCurr = currData.reduce((a, b) => a + b, 0);
                tendenciaCurr = sumCurr; // For past years, tendency is just the actual total.
            }
            
            if (jbpMainChartInstance) {
                jbpMainChartInstance.destroy();
            }
            if (jbpSideChartInstance) {
                jbpSideChartInstance.destroy();
            }

            const formatValue = (val) => {
                if (indicator === "faturamento" || indicator === "perda_valor" || indicator === "bonificacao_valor") return formatCurrency(val);
                if (indicator === "peso") return formatTons(val, 1);
                return formatInteger(val);
            };

            
            // Render Side Chart for Projections
            const sideCtx = document.getElementById("jbpSideChart");
            const sideContainer = document.getElementById("jbpSideChartContainer");
            
            if (sideCtx && sideContainer) {
                sideContainer.classList.remove('hidden');
                
                jbpSideChartInstance = new Chart(sideCtx, {
                    type: "bar",
                    data: {
                        labels: ["Total Ant.", "Tendência"],
                        datasets: [
                            {
                                data: [totalPrev, tendenciaCurr],
                                backgroundColor: [
                                    "rgba(241, 245, 249, 0.8)", // Color matching Ano Anterior
                                    "rgba(56, 189, 248, 0.8)"   // Color matching Ano Atual
                                ],
                                borderColor: [
                                    "#f1f5f9",
                                    "#38bdf8"
                                ],
                                borderWidth: 1,
                                borderRadius: 4
                            }
                        ]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: {
                            legend: {
                                display: false
                            },
                            tooltip: {
                                bodyFont: { size: 10 },
                                padding: 6,
                                callbacks: {
                                    title: function() {
                                        return '';
                                    },
                                    label: function(context) {
                                        return `${context.label}: ${formatValue(context.raw)}`;
                                    }
                                }
                            },
                            datalabels: { display: false }
                        },
                        scales: {
                            y: {
                                display: false, // Hide Y axis to save space
                                beginAtZero: true
                            },
                            x: {
                                grid: { display: false },
                                ticks: {
                                    color: "#cbd5e1",
                                    font: { size: 10 }
                                }
                            }
                        }
                    }
                });
            }

            jbpMainChartInstance = new Chart(ctx, {
                type: "bar",
                data: {
                    labels: months,
                    datasets: [
                        {
                            label: `Ano ${prevYear}`,
                            data: prevData,
                            backgroundColor: "rgba(100, 136, 179, 0.8)",
                            borderColor: "#6488B3",
                            borderWidth: 1,
                            borderRadius: 4
                        },
                        {
                            label: `Ano ${baseYear}`,
                            data: currData,
                            backgroundColor: "rgba(233, 67, 86, 0.8)",
                            borderColor: "#E94356",
                            borderWidth: 1,
                            borderRadius: 4
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: {
                            labels: { color: "#cbd5e1" }
                        },
                        tooltip: {
                            mode: "index",
                            intersect: false,
                            callbacks: {
                                label: function(context) {
                                    return `${context.dataset.label}: ${formatValue(context.raw)}`;
                                }
                            }
                        },
                        datalabels: { display: false }
                    },
                    scales: {
                        y: {
                            beginAtZero: true,
                            grid: { color: "rgba(255, 255, 255, 0.05)" },
                            ticks: {
                                color: "#94a3b8",
                                callback: function(value) {
                                    if (value === 0) return "0";
                                    if (value >= 1000000) return (value / 1000000).toFixed(1) + "M";
                                    if (value >= 1000) return (value / 1000).toFixed(1) + "k";
                                    return value;
                                }
                            }
                        },
                        x: {
                            grid: { display: false },
                            ticks: { color: "#94a3b8" }
                        }
                    }
                }
            });
        }

        
        function renderJbpMiniCharts() {
            if (!jbpMiniChart1Container || !jbpMiniChart2Container) return;

            const mesFilterVal = jbpMesFilter?.value || 'todos';
            const isTodos = mesFilterVal === 'todos';
            const mesNum = parseInt(mesFilterVal);
            
            const monthNames = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
            const mesLabel = isTodos ? "Todos os Meses" : monthNames[mesNum - 1];
            
            if (jbpMini1Mes) jbpMini1Mes.textContent = mesLabel;
            if (jbpMini2Mes) jbpMini2Mes.textContent = mesLabel;

            const baseYear = parseInt(jbpAnoFilter.value) || new Date().getFullYear();

            const ind1 = jbpMiniChart1Select?.value || 'faturamento';
            const ind2 = jbpMiniChart2Select?.value || 'perda_valor';

            const map1 = new Map();
            const map2 = new Map();
            let total1 = 0;
            let total2 = 0;

            jbpPanelData.forEach(row => {
                if (row.ano === baseYear && (isTodos || row.mes === mesNum)) {
                    const key = row.codcli; 
                    const nome = row.cliente_nome || row.rede || "Desconhecido";
                    
                    const val1 = row[ind1] || 0;
                    const val2 = row[ind2] || 0;
                    
                    total1 += val1;
                    total2 += val2;

                    if (!map1.has(key)) map1.set(key, { nome, cidade: row.cidade || "", bairro: row.bairro || "", valor: 0 });
                    if (!map2.has(key)) map2.set(key, { nome, cidade: row.cidade || "", bairro: row.bairro || "", valor: 0 });

                    map1.get(key).valor += val1;
                    map2.get(key).valor += val2;
                }
            });

            const formatValue = (val, indicator) => {
                if (indicator === "faturamento" || indicator === "perda_valor" || indicator === "bonificacao_valor") return formatCurrency(val);
                if (indicator === "peso") return formatTons(val, 1);
                return formatInteger(val);
            };

            const renderBars = (map, total, container, indicator) => {
                let arr = Array.from(map.values()).filter(item => item.valor > 0);
                arr.sort((a, b) => b.valor - a.valor);
                
                if (arr.length === 0) {
                    container.innerHTML = '<div class="text-[10px] text-slate-500 italic py-2 text-center">Sem dados</div>';
                    return;
                }

                let html = '';
                const maxValor = arr[0].valor;
                
                // Color mapping logic
                const isPerda = indicator === 'perda_valor';
                const isBonificacao = indicator === 'bonificacao_valor';
                const isVolume = indicator === 'caixas' || indicator === 'peso';
                
                let barColor = 'bg-orange-500/80';
                if (isPerda) barColor = 'bg-red-500/80';
                else if (isBonificacao) barColor = 'bg-purple-500/80';
                else if (isVolume) barColor = 'bg-blue-500/80';

                arr.forEach((item, index) => {
                    const pctOfTotal = total > 0 ? (item.valor / total) * 100 : 0;
                    const pctOfMax = maxValor > 0 ? (item.valor / maxValor) * 100 : 0;
                    
                    const tooltipText = `${index + 1}º | ${item.nome}
Cidade: ${item.cidade || 'N/A'} | Bairro: ${item.bairro || 'N/A'}
Valor: ${formatValue(item.valor, indicator)}`;
                    
                    html += `
                        <div class="relative w-full mb-2 group cursor-default jbp-mini-bar" data-tooltip="${escapeHtml(tooltipText)}">
                            <div class="w-full bg-slate-800/50 rounded h-5 relative overflow-hidden">
                                <div class="${barColor} h-full absolute left-0 top-0 transition-all duration-500" style="width: ${pctOfMax}%"></div>
                            </div>
                            <div class="absolute inset-0 flex justify-between items-center px-1 text-[9px] font-medium z-10 pointer-events-none">
                                <span class="text-white truncate drop-shadow-md pr-1" style="max-width: 70%;">${index + 1}. ${escapeHtml(item.nome)}</span>
                                <span class="text-white drop-shadow-md shrink-0">${formatPercentage(pctOfTotal, 1)}</span>
                            </div>
                        </div>
                    `;
                });
                container.innerHTML = html;
            };

            renderBars(map1, total1, jbpMiniChart1Container, ind1);
            renderBars(map2, total2, jbpMiniChart2Container, ind2);
        }

        function renderJbpTable() {
            const baseYear = parseInt(jbpAnoFilter.value) || new Date().getFullYear();
            let html = "";

            const redesSelecionadas = jbpPanelEntities.filter(e => e.type === "rede");
            const clientesSelecionados = jbpPanelEntities.filter(e => e.type === "cliente");
            const isSingleRedeView = redesSelecionadas.length === 1 && clientesSelecionados.length === 0;

            const groupedData = {};


            if (!isSingleRedeView) {
                jbpPanelEntities.forEach(entity => {
                    const entityKey = entity.id;
                    groupedData[entityKey] = {
                        id: entityKey,
                        name: entity.name,
                        type: entity.type,
                        months: new Array(12).fill(null).map(() => ({
                            faturamento: 0, peso: 0, caixas: 0, perda_valor: 0, bonificacao_valor: 0, clientes_positivados: 0, total_mix: 0, clientes_inovacoes: 0
                        }))
                    };
                });
            } else {
                // Pre-populate with distinct clients found in data for this single rede
                // Optimized: create client lookup to avoid O(N^2) Array.find() inside loop
                const clientLookup = new Map();
                for (let i = 0; i < jbpPanelData.length; i++) {
                    const row = jbpPanelData[i];
                    if (row.codcli && !clientLookup.has(row.codcli)) {
                        clientLookup.set(row.codcli, row);
                    }
                }

                for (const [codcli, clientData] of clientLookup.entries()) {
                    groupedData[codcli] = {
                        id: codcli,
                        name: clientData ? clientData.cliente_nome : codcli,
                        bairro: clientData ? clientData.bairro : null,
                        cidade: clientData ? clientData.cidade : null,
                        type: "cliente",
                        months: new Array(12).fill(null).map(() => ({
                            faturamento: 0, peso: 0, caixas: 0, perda_valor: 0, bonificacao_valor: 0, clientes_positivados: 0, total_mix: 0, clientes_inovacoes: 0
                        }))
                    };
                }
            }


            jbpPanelData.forEach(row => {
                if (row.ano !== baseYear) return;
                const mIdx = row.mes - 1;
                if (mIdx < 0 || mIdx > 11) return;

                let matchId = null;
                if (isSingleRedeView) {
                    matchId = row.codcli;
                } else {
                    if (row.rede && jbpPanelEntities.some(e => e.type === "rede" && e.id === row.rede)) {
                        matchId = row.rede;
                    } else if (row.codcli && jbpPanelEntities.some(e => e.type === "cliente" && e.id === row.codcli)) {
                        matchId = row.codcli;
                    }
                }

                if (matchId && groupedData[matchId]) {
                    if (!groupedData[matchId].bairro && row.bairro) groupedData[matchId].bairro = row.bairro;
                    if (!groupedData[matchId].cidade && row.cidade) groupedData[matchId].cidade = row.cidade;
                    const m = groupedData[matchId].months[mIdx];
                    m.faturamento += (row.faturamento || 0);
                    m.peso += (row.peso || 0);
                    m.caixas += (row.caixas || 0);
                    m.perda_valor += (row.perda_valor || 0);
                    m.bonificacao_valor += (row.bonificacao_valor || 0);
                    m.clientes_positivados += (row.clientes_positivados || 0);
                    m.total_mix = Math.max(m.total_mix, row.total_mix || 0);
                    m.clientes_inovacoes += (row.clientes_inovacoes || 0);
                }
            });

            const generateRowHtml = (label, dataFn, formatFn, isTotal = false, rowClass = "") => {
                let rowTotal = 0;
                let activeMonths = 0;
                const cells = new Array(12).fill(0).map((_, i) => {
                    const val = dataFn(i);
                    rowTotal += val;
                    if (val > 0) activeMonths++;
                    return `<td class="px-2 py-2 text-center whitespace-nowrap">${val === 0 ? "-" : escapeHtml(formatFn(val))}</td>`;
                }).join("");

                const finalTotal = isTotal ? rowTotal : (activeMonths > 0 ? (rowTotal / activeMonths) : 0);
                return `
                    <tr class="${rowClass} hover:bg-white/5 transition-colors">
                        <td class="px-4 py-2 font-medium whitespace-nowrap border-r border-white/5 bg-slate-800/30">${escapeHtml(label)}</td>
                        ${cells}
                        <td class="px-4 py-2 text-right font-bold text-orange-400 whitespace-nowrap bg-slate-800/30">${escapeHtml(formatFn(finalTotal))}</td>
                    </tr>
                `;
            };

            Object.values(groupedData).forEach(group => {
                html += `
                    <tr class="bg-slate-700/50">
                        <td colspan="14" class="px-4 py-2 font-bold text-white text-base">
                            ${group.type === "rede" ? "🏢 REDE: " : "👤 CLIENTE: "} ${escapeHtml(group.name)}${group.type === "cliente" && (group.bairro || group.cidade) ? " - " + escapeHtml([group.bairro, group.cidade].filter(Boolean).join(", ")) : ""}
                        </td>
                    </tr>
                    <tr class="text-[11px] text-slate-400 uppercase bg-slate-800/80 font-semibold border-b border-white/5">
                        <td class="px-4 py-2 rounded-tl-lg border-r border-white/5">Indicadores</td>
                        <td class="px-2 py-2 text-center">J</td>
                        <td class="px-2 py-2 text-center">F</td>
                        <td class="px-2 py-2 text-center">M</td>
                        <td class="px-2 py-2 text-center">A</td>
                        <td class="px-2 py-2 text-center">M</td>
                        <td class="px-2 py-2 text-center">J</td>
                        <td class="px-2 py-2 text-center">J</td>
                        <td class="px-2 py-2 text-center">A</td>
                        <td class="px-2 py-2 text-center">S</td>
                        <td class="px-2 py-2 text-center">O</td>
                        <td class="px-2 py-2 text-center">N</td>
                        <td class="px-2 py-2 text-center">D</td>
                        <td class="px-4 py-2 text-right text-orange-400/80 rounded-tr-lg">Total / Média</td>
                    </tr>
                `;

                html += generateRowHtml("FATURAMENTO", i => group.months[i].faturamento, formatCurrency, true);
                html += generateRowHtml("TONELADAS", i => group.months[i].peso, v => formatTons(v, 1), true);
                html += generateRowHtml("QTD. CAIXAS", i => group.months[i].caixas, formatInteger, true);
                
                html += generateRowHtml("MIX PDV", i => group.months[i].total_mix, formatInteger, false);
                
                // Custom row for INOVAÇÕES to make it clickable
                let inovacoesTotal = 0;
                let inovacoesActiveMonths = 0;
                const inovCells = new Array(12).fill(0).map((_, i) => {
                    const val = group.months[i].clientes_inovacoes;
                    inovacoesTotal += val;
                    if (val > 0) inovacoesActiveMonths++;
                    const displayVal = val === 0 ? "-" : escapeHtml(formatInteger(val));
                    // Make it clickable if > 0
                    if (val > 0) {
                        return `<td class="px-2 py-2 text-center whitespace-nowrap"><a href="#" onclick="openInovacoesModal(event, ${baseYear}, ${i + 1}, '${group.id}', '${group.type}')" class="text-blue-400 hover:text-blue-300 underline underline-offset-2">${displayVal}</a></td>`;
                    }
                    return `<td class="px-2 py-2 text-center whitespace-nowrap">${displayVal}</td>`;
                }).join("");
                
                const inovacoesMedia = inovacoesActiveMonths > 0 ? (inovacoesTotal / inovacoesActiveMonths) : 0;
                
                html += `
                    <tr class="hover:bg-white/5 transition-colors">
                        <td class="px-4 py-2 font-medium whitespace-nowrap border-r border-white/5 bg-slate-800/30">INOVAÇÕES</td>
                        ${inovCells}
                        <td class="px-4 py-2 text-right font-bold text-orange-400 whitespace-nowrap bg-slate-800/30">${escapeHtml(formatInteger(inovacoesMedia))}</td>
                    </tr>
                `;

                html += generateRowHtml("BONIFICAÇÃO", i => group.months[i].bonificacao_valor, formatCurrency, true);
                html += generateRowHtml("PERDAS", i => group.months[i].perda_valor, formatCurrency, true, "text-red-400");
            });

            if(jbpTableBody) jbpTableBody.innerHTML = html;
        }
        
        window.removeJbpEntity = removeJbpEntity;
        window.addJbpEntity = addJbpEntity;


        async function loadComparisonView() {
            window.showDashboardLoading("comparison-view");

            if (typeof initComparisonFilters === 'function' && (!comparisonSupervisorFilterDropdown.children.length || comparisonSupervisorFilterDropdown.children.length === 0)) {
                await initComparisonFilters();
            }

            let pFornecedorValue = selectedComparisonSuppliers.length > 0 ? selectedComparisonSuppliers : null;
            if (comparisonPastaFilter && comparisonPastaFilter.value !== 'ambas') {
                const pastaSuppliers = comparisonPastaFilter.value === 'ELMA' ? ['707', '708', '752'] : ['1119'];
                if (!pFornecedorValue) {
                    pFornecedorValue = [...pastaSuppliers];
                } else {
                    const combined = new Set([...pFornecedorValue, ...pastaSuppliers]);
                    pFornecedorValue = Array.from(combined);
                }
            }

            const filters = {
                p_filial: selectedComparisonFiliais.length > 0 ? selectedComparisonFiliais : null,
                p_cidade: selectedComparisonCities.length > 0 ? selectedComparisonCities : null,
                p_supervisor: selectedComparisonSupervisors.length > 0 ? selectedComparisonSupervisors : null,
                p_vendedor: selectedComparisonSellers.length > 0 ? selectedComparisonSellers : null,
                p_fornecedor: pFornecedorValue,
                p_produto: selectedComparisonProducts.length > 0 ? selectedComparisonProducts : null,
                p_tipovenda: selectedComparisonTiposVenda.length > 0 ? selectedComparisonTiposVenda : null,
                p_rede: selectedComparisonRedes.length > 0 ? selectedComparisonRedes : null,
                p_categoria: selectedComparisonCategorias.length > 0 ? selectedComparisonCategorias : null,
                p_ano: comparisonAnoFilter.value,
                p_mes: comparisonMesFilter.value
            };


            const cacheKey = generateCacheKey('comparison_view_data', filters);
            let data = null;

            try {
                const cachedEntry = await getFromCache(cacheKey);
                if (cachedEntry && cachedEntry.data) {
                    AppLog.log('Serving Comparison View from Cache');
                    data = cachedEntry.data;
                }

            } catch (e) { AppLog.warn('Cache error:', e); }

            if (!data) {
                const { data: rpcData, error } = await supabase.rpc('get_comparison_view_data', filters);

                if (error) {
                    AppLog.error("RPC Error:", error);
                    window.hideDashboardLoading('comparison-view');
                    if (error.message.includes('function get_comparison_view_data') && error.message.includes('does not exist')) {
                        window.showToast('error', "A função 'get_comparison_view_data' não foi encontrada no banco de dados. \n\nPor favor, execute o script 'sql/fix_comparison_view_quotes_inativo.sql' no Supabase SQL Editor para corrigir isso.");
                    }
                    return;
                }
                data = rpcData;
                saveToCache(cacheKey, data);
            }

            // Map RPC Data to UI format
            const metrics = mapRpcDataToMetrics(data);

            // Render KPIs
            renderKpiCards(metrics.kpis);

            // Render Charts
            renderComparisonCharts(metrics.charts);

            // Render Table
            renderSupervisorTable(metrics.supervisorData);

            window.hideDashboardLoading('comparison-view');
        }
        window.loadComparisonView = loadComparisonView;

        function mapRpcDataToMetrics(data) {
            if (!data) return { kpis: [], charts: {}, supervisorData: {} };

            // Trend Factor
            const trendFactor = (useTendencyComparison && data.trend_info && data.trend_info.allowed) ? data.trend_info.factor : 1;

            // Apply Trend to Current Base Values
            const curF = data.current_kpi.f * trendFactor;
            const curP = data.current_kpi.p * trendFactor;
            const curC = Math.round(data.current_kpi.c * trendFactor);

            // 1. Process KPIs
            const kpis = [
                { title: 'Faturamento Total', current: curF, history: data.history_kpi.f / 3, format: 'currency' },
                { title: 'Peso Total (Ton)', current: curP/1000, history: (data.history_kpi.p/3)/1000, format: 'decimal' },
                { title: 'Clientes Atendidos', current: curC, history: data.history_kpi.c / 3, format: 'integer' },
                { title: 'Ticket Médio', 
                  current: curC > 0 ? curF / curC : 0, 
                  history: data.history_kpi.c > 0 ? (data.history_kpi.f/3) / (data.history_kpi.c/3) : 0, 
                  format: 'currency' 
                },
                { title: 'Mix por PDV (Pepsico)', current: Number(data.current_kpi.mix_pepsico.toFixed(2)), history: Number((data.history_kpi.sum_mix_pepsico / 3).toFixed(2)), format: 'decimal_2' },
                { title: 'Mix Salty', current: Math.round(data.current_kpi.pos_salty * trendFactor), history: Math.round(data.history_kpi.sum_pos_salty / 3), format: 'integer' },
                { title: 'Mix Foods', current: Math.round(data.current_kpi.pos_foods * trendFactor), history: Math.round(data.history_kpi.sum_pos_foods / 3), format: 'integer' },
                { title: 'Positivação Diária', current: ((data.current_kpi.total_pos_diaria || 0) / (data.current_kpi.days_passed || 1)) / (data.current_kpi.valid_vendors || 1), history: data.history_kpi.avg_pos_diaria || 0, format: 'decimal' }
            ];

            // 2. Weekly Chart Logic
            const currentDaily = data.current_daily || [];
            const historyDaily = data.history_daily || [];
            
            const getWeekIdx = (dateStr) => {
                const d = new Date(dateStr);
                const firstDay = new Date(d.getFullYear(), d.getMonth(), 1);
                const offset = firstDay.getDay(); 
                const dayOfMonth = d.getDate();
                return Math.floor((dayOfMonth + offset - 1) / 7);
            };

            const weeklyCurrent = new Array(6).fill(0);
            const weeklyHistory = new Array(6).fill(0);

            // 4. Daily Chart Init (moved up for shared logic)
            const dailyDataByWeek = new Array(6).fill(0).map(() => new Array(7).fill(0)); // 6 weeks, 7 days

            // --- Trend Logic Implementation ---
            // 1. Calculate Actuals & Find Last Sales Date
            let maxDateStr = '0000-00-00';
            let currentActualTotal = 0;

            currentDaily.forEach(item => {
                if (item.d > maxDateStr) maxDateStr = item.d;
                currentActualTotal += item.f;
                
                const idx = getWeekIdx(item.d + 'T12:00:00');
                if (idx >= 0 && idx < 6) {
                    weeklyCurrent[idx] += item.f;
                    
                    // Fill Daily Actuals
                    const d = new Date(item.d + 'T12:00:00');
                    const dayIdx = d.getDay();
                    dailyDataByWeek[idx][dayIdx] += item.f;
                }
            });

            // 2. Apply Trend Projection (if enabled and applicable)
            if (useTendencyComparison && data.trend_info && data.trend_info.allowed && maxDateStr !== '0000-00-00') {
                const lastSalesDate = new Date(maxDateStr + 'T12:00:00');
                const year = lastSalesDate.getFullYear();
                const month = lastSalesDate.getMonth();
                const monthStart = new Date(year, month, 1);
                const monthEnd = new Date(year, month + 1, 0);

                const isWorkingDay = (d) => {
                    const day = d.getDay();
                    const dateStr = d.toISOString().split('T')[0];
                    // Access global holidays if available
                    const hols = (typeof holidays !== 'undefined') ? holidays : []; 
                    return day !== 0 && day !== 6 && !hols.includes(dateStr);
                };

                // A. Process History to build Weights Matrix [Week][Day]
                const historySums = new Array(6).fill(0).map(() => new Array(7).fill(0));
                const historyCounts = new Array(6).fill(0).map(() => new Array(7).fill(0));

                historyDaily.forEach(item => {
                    const idx = getWeekIdx(item.d + 'T12:00:00');
                    if (idx >= 0 && idx < 6) {
                        const d = new Date(item.d + 'T12:00:00');
                        const dayIdx = d.getDay();
                        historySums[idx][dayIdx] += item.f;
                        historyCounts[idx][dayIdx]++;
                    }
                });

                const historyWeights = historySums.map((week, wIdx) => 
                    week.map((sum, dIdx) => {
                        const count = historyCounts[wIdx][dIdx];
                        return count > 0 ? sum / count : 0;
                    })
                );

                // B. Calculate Run Rate and Total Projected Pot
                let passedWorkingDays = 0;
                let curr = new Date(monthStart);
                while (curr <= lastSalesDate) {
                    if (isWorkingDay(curr)) passedWorkingDays++;
                    curr.setDate(curr.getDate() + 1);
                }

                const dailyRunRate = passedWorkingDays > 0 ? currentActualTotal / passedWorkingDays : 0;
                
                // Identify Future Working Days
                const futureDays = []; 
                let iter = new Date(lastSalesDate);
                iter.setDate(iter.getDate() + 1); // Start from next day

                while (iter <= monthEnd) {
                    if (isWorkingDay(iter)) {
                        const idx = getWeekIdx(iter.toISOString());
                        const dayIdx = iter.getDay();
                        if (idx >= 0 && idx < 6) {
                            futureDays.push({ weekIdx: idx, dayIdx: dayIdx });
                        }
                    }
                    iter.setDate(iter.getDate() + 1);
                }

                const totalProjectedPot = dailyRunRate * futureDays.length;

                // C. Distribute Pot
                let totalWeightDenominator = 0;
                futureDays.forEach(day => {
                    totalWeightDenominator += historyWeights[day.weekIdx][day.dayIdx];
                });

                futureDays.forEach(day => {
                    let allocation = 0;
                    if (totalWeightDenominator > 0) {
                        const weight = historyWeights[day.weekIdx][day.dayIdx];
                        allocation = totalProjectedPot * (weight / totalWeightDenominator);
                    } else {
                        // Fallback to equal distribution if no history for these specific slots
                        allocation = dailyRunRate; 
                    }
                    
                    weeklyCurrent[day.weekIdx] += allocation;
                    dailyDataByWeek[day.weekIdx][day.dayIdx] += allocation;
                });
            }

            historyDaily.forEach(item => {
                const idx = getWeekIdx(item.d + 'T12:00:00'); // Safe Timezone
                if (idx >= 0 && idx < 6) weeklyHistory[idx] += item.f;
            });

            // Normalize History (Quarter Sum -> Average Month)
            for(let i=0; i<6; i++) weeklyHistory[i] = weeklyHistory[i] / 3;

            // Trim empty tail weeks dynamically
            let lastActiveIndex = -1;
            for (let i = 5; i >= 0; i--) {
                if (weeklyCurrent[i] > 0 || weeklyHistory[i] > 0) {
                    lastActiveIndex = i;
                    break;
                }
            }
            const numWeeksToKeep = Math.max(4, lastActiveIndex + 1);

            const trimmedWeeklyCurrent = weeklyCurrent.slice(0, numWeeksToKeep);
            const trimmedWeeklyHistory = weeklyHistory.slice(0, numWeeksToKeep);
            const trimmedDailyDataByWeek = dailyDataByWeek.slice(0, numWeeksToKeep);

            const weeklyLabels = Array.from({ length: numWeeksToKeep }, (_, i) => `Semana ${i + 1}`);

            // 3. Monthly Chart (History Months + Current)
            const monthlyData = (data.history_monthly || []).map(m => ({
                label: m.m, // YYYY-MM
                fat: m.f,
                clients: m.c
            }));
            
            monthlyData.push({ label: 'Atual', fat: curF, clients: curC });

            // 4. Daily Chart Datasets
            const dayNames = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
            const dailyColors = [
                '#94a3b8', // Domingo (Slate)
                '#60a5fa', // Segunda (Blue)
                '#6488B3', // Terça
                '#D9E6FA', // Quarta
                '#E94356', // Quinta
                '#316a9a', // Sexta (Dark Blue - new palette)
                '#a78bfa'  // Sabado (Purple)
            ];

            const datasetsDaily = dayNames.map((name, i) => ({
                label: name,
                data: trimmedDailyDataByWeek.map(weekData => weekData[i]),
                backgroundColor: dailyColors[i],
                borderColor: dailyColors[i]
            }));

            // 5. Supervisor Table
            const supervisorData = {};
            (data.supervisor_data || []).forEach(s => {
                supervisorData[s.name] = { current: s.current * trendFactor, history: s.history / 3 };
            });

            return {
                kpis,
                charts: {
                    weeklyCurrent: trimmedWeeklyCurrent,
                    weeklyHistory: trimmedWeeklyHistory,
                    monthlyData,
                    dailyData: {
                        labels: weeklyLabels,
                        datasets: datasetsDaily
                    }
                },
                supervisorData
            };
        }

        function getMonthWeeksDistribution(date) {
            const year = date.getFullYear(); // Local time for simplicity
            const month = date.getMonth();

            const startOfMonth = new Date(year, month, 1);
            const endOfMonth = new Date(year, month + 1, 0);

            const weeks = [];
            let currentStart = new Date(startOfMonth);

            while (currentStart <= endOfMonth) {
                // Find end of week (Saturday or end of month)
                const dayOfWeek = currentStart.getDay(); // 0 (Sun) -> 6 (Sat)
                const daysToSaturday = 6 - dayOfWeek;

                let currentEnd = new Date(currentStart);
                currentEnd.setDate(currentStart.getDate() + daysToSaturday);

                if (currentEnd > endOfMonth) currentEnd = new Date(endOfMonth);

                // Count working days (Mon-Fri)
                let workingDays = 0;
                const temp = new Date(currentStart);
                while(temp <= currentEnd) {
                    const d = temp.getDay();
                    if (d >= 1 && d <= 5) workingDays++;
                    temp.setDate(temp.getDate() + 1);
                }

                weeks.push({ start: new Date(currentStart), end: new Date(currentEnd), workingDays });

                // Next week starts Sunday (or day after currentEnd)
                currentStart = new Date(currentEnd);
                currentStart.setDate(currentStart.getDate() + 1);
            }

            return { weeks };
        }

        function calculateUnifiedMetrics(currentSales, historySales) {
            // Determine Reference Date (Target Month)
            // Re-using logic from fetchComparisonData or inferring from currentSales
            // Ideally we pass refDate, but we can infer from currentSales[0] or default
            let refDate;
            if (currentSales && currentSales.length > 0 && currentSales[0].dtped) {
                refDate = new Date(currentSales[0].dtped);
            } else {
                // Fallback: If no current sales, use filter logic or lastSalesDate
                const selectedYear = comparisonAnoFilter.value;
                const selectedMonth = comparisonMesFilter.value;
                const defaultRefDate = lastSalesDate ? new Date(lastSalesDate) : new Date();

                if (selectedYear && selectedYear !== 'todos' && selectedYear !== '') {
                    const year = parseInt(selectedYear);
                    if (selectedMonth && selectedMonth !== '') {
                        refDate = new Date(Date.UTC(year, parseInt(selectedMonth), 15));
                    } else {
                        const currentYear = defaultRefDate.getFullYear();
                        if (year === currentYear) refDate = defaultRefDate;
                        else refDate = new Date(Date.UTC(year, 11, 15));
                    }
                } else {
                    refDate = defaultRefDate;
                }
            }

            const currentYear = refDate.getFullYear();
            const currentMonth = refDate.getMonth(); // 0-11 local or UTC depending on how we handle

            // Generate weeks structure for current (target) month
            // Ensure refDate is handled correctly as UTC or Local.
            // The getMonthWeeksDistribution uses local Date methods (getFullYear, getMonth).
            // We should ensure consistency.
            const { weeks } = getMonthWeeksDistribution(refDate);
            const currentMonthWeeks = weeks;

            const metrics = {
                current: { fat: 0, peso: 0, clients: 0, mixPepsico: 0, positivacaoSalty: 0, positivacaoFoods: 0 },
                history: { fat: 0, peso: 0, avgFat: 0, avgPeso: 0, avgClients: 0, avgMixPepsico: 0, avgPositivacaoSalty: 0, avgPositivacaoFoods: 0 },
                charts: {
                    weeklyCurrent: new Array(currentMonthWeeks.length).fill(0),
                    weeklyHistory: new Array(currentMonthWeeks.length).fill(0),
                    monthlyData: [], // { label, fat, clients }
                    dailyData: { datasets: [], labels: [] }
                },
                supervisorData: {} // { sup: { current, history } }
            };

            // Helper to get week index
            const getWeekIndex = (date) => {
                const d = typeof date === 'number' ? new Date(date) : new Date(date);
                if (!d || isNaN(d.getTime())) return -1;
                for(let i=0; i<currentMonthWeeks.length; i++) {
                    if (d >= currentMonthWeeks[i].start && d <= currentMonthWeeks[i].end) return i;
                }
                return -1;
            };

            // 1. Process Current Sales
            const currentClientsSet = new Set();

            currentSales.forEach(s => {
                const val = Number(s.vlvenda) || 0;
                const peso = Number(s.totpesoliq) || 0;

                metrics.current.fat += val;
                metrics.current.peso += peso;

                if (s.codcli) currentClientsSet.add(s.codcli);

                // Supervisor
                if (s.superv) {
                    if (!metrics.supervisorData[s.superv]) metrics.supervisorData[s.superv] = { current: 0, history: 0 };
                    metrics.supervisorData[s.superv].current += val;
                }

                // Weekly Chart
                const d = s.dtped ? new Date(s.dtped) : null;
                if (d) {
                    const wIdx = getWeekIndex(d);
                    if (wIdx !== -1) metrics.charts.weeklyCurrent[wIdx] += val;
                }
            });
            metrics.current.clients = currentClientsSet.size;

            // 2. Process History Sales
            const historyMonths = new Map(); // monthKey -> { fat, clients: Set }

            historySales.forEach(s => {
                const val = Number(s.vlvenda) || 0;
                const d = s.dtped ? new Date(s.dtped) : null;

                metrics.history.fat += val;
                metrics.history.peso += (Number(s.totpesoliq) || 0);

                // Supervisor
                if (s.superv) {
                    if (!metrics.supervisorData[s.superv]) metrics.supervisorData[s.superv] = { current: 0, history: 0 };
                    metrics.supervisorData[s.superv].history += val;
                }

                if (d) {
                    // Weekly History (Approximate mapping: map day of month to week index)
                    // If we want rigorous average per week number, we should map based on day 1-7, 8-14, etc?
                    // Or match week index of the historical month?
                    // Let's use getWeekIndex concept applied to the historical date's day-of-month projected to current month structure?
                    // Simple approach: Map by day of month to current week ranges
                    // This aligns "Start of month" behavior.

                    // Project date to current month/year for bucket finding
                    const projectedDate = new Date(Date.UTC(currentYear, currentMonth, d.getUTCDate()));
                    const wIdx = getWeekIndex(projectedDate);
                    if (wIdx !== -1) metrics.charts.weeklyHistory[wIdx] += val;

                    // Monthly Data Aggregation
                    const monthKey = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
                    if (!historyMonths.has(monthKey)) historyMonths.set(monthKey, { fat: 0, clients: new Set() });
                    const mData = historyMonths.get(monthKey);
                    mData.fat += val;
                    if(s.codcli) mData.clients.add(s.codcli);
                }
            });

            // 3. Averages
            const historyMonthCount = historyMonths.size || 1;
            metrics.history.avgFat = metrics.history.fat / historyMonthCount;
            metrics.history.avgPeso = metrics.history.peso / historyMonthCount;

            let totalHistoryClients = 0;
            historyMonths.forEach(m => totalHistoryClients += m.clients.size);
            metrics.history.avgClients = totalHistoryClients / historyMonthCount;

            // Normalize Weekly History
            metrics.charts.weeklyHistory = metrics.charts.weeklyHistory.map(v => v / historyMonthCount);
            // Normalize Supervisor History
            Object.values(metrics.supervisorData).forEach(d => d.history /= historyMonthCount);

            // Prepare Monthly Chart Data (History Months + Current Month)
            // Sort history months
            const sortedMonths = Array.from(historyMonths.keys()).sort();
            sortedMonths.forEach(key => {
                const [y, m] = key.split('-');
                const label = new Date(Date.UTC(y, m, 1)).toLocaleDateString('pt-BR', { month: 'short' });
                const mData = historyMonths.get(key);
                metrics.charts.monthlyData.push({ label, fat: mData.fat, clients: mData.clients.size });
            });
            // Add Current
            metrics.charts.monthlyData.push({
                label: 'Atual',
                fat: metrics.current.fat,
                clients: metrics.current.clients
            });

            // Prepare Daily Chart (Current Month Day-by-Day or Week-Day breakdown?)
            // External app shows "Faturamento por Dia da Semana" (Daily Breakdown by Week)
            // It maps Mon-Sun for each week.
            const dayNames = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
            const dailyDataByWeek = currentMonthWeeks.map(() => new Array(7).fill(0));

            currentSales.forEach(s => {
                const d = s.dtped ? new Date(s.dtped) : null;
                if(d) {
                    const wIdx = getWeekIndex(d);
                    if(wIdx !== -1) {
                        dailyDataByWeek[wIdx][d.getUTCDay()] += (Number(s.vlvenda) || 0);
                    }
                }
            });

            const dailyColors = [
                '#94a3b8', // Domingo (Slate)
                '#60a5fa', // Segunda (Blue)
                '#6488B3', // Terça
                '#D9E6FA', // Quarta
                '#E94356', // Quinta
                '#316a9a', // Sexta (Dark Blue - new palette)
                '#a78bfa'  // Sabado (Purple)
            ];

            const datasetsDaily = dayNames.map((name, i) => ({
                label: name,
                data: dailyDataByWeek.map(weekData => weekData[i]),
                backgroundColor: dailyColors[i],
                borderColor: dailyColors[i]
            }));

            metrics.charts.dailyData = {
                labels: currentMonthWeeks.map((_, i) => `Semana ${i+1}`),
                datasets: datasetsDaily
            };

            const kpis = [
                { title: 'Faturamento Total', current: metrics.current.fat, history: metrics.history.avgFat, format: 'currency' },
                { title: 'Peso Total (Ton)', current: metrics.current.peso/1000, history: metrics.history.avgPeso/1000, format: 'decimal' },
                { title: 'Clientes Atendidos', current: metrics.current.clients, history: metrics.history.avgClients, format: 'integer' },
                // Placeholder for Mix (requires product details logic not fully implemented in simplified version)
                { title: 'Ticket Médio', current: metrics.current.clients ? metrics.current.fat/metrics.current.clients : 0, history: metrics.history.avgClients ? metrics.history.avgFat/metrics.history.avgClients : 0, format: 'currency' }
            ];

            return { kpis, charts: metrics.charts, supervisorData: metrics.supervisorData };
        }

        function renderKpiCards(kpis) {
            const container = document.getElementById('comparison-kpi-container');
            if (!container) return;

            const fmt = (val, format) => {
                if (format === 'currency') return formatCurrency(val);
                if (format === 'decimal') return formatNumber(val, 3);
                if (format === 'decimal_2') return formatNumber(val, 2);
                return formatInteger(val);
            };

            // ⚡ Bolt Optimization: Use template strings instead of multiple document.createElement calls
            container.innerHTML = kpis.map(kpi => {
                const variation = calcVariation(kpi.current, kpi.history);
                const colorClass = variation > 0 ? 'text-green-400' : 'text-red-400';

                // Determine glow color
                let glowClass = 'kpi-glow-blue';
                if (kpi.title.includes('Faturamento')) glowClass = 'kpi-glow-green';
                else if (kpi.title.includes('Peso')) glowClass = 'kpi-glow-blue';
                else if (kpi.title.includes('Clientes')) glowClass = 'kpi-glow-purple';

                return `
                    <div class="kpi-card p-4 rounded-lg text-center kpi-glow-base ${glowClass}">
                        <p class="text-slate-300 text-sm">${escapeHtml(kpi.title)}</p>
                        <p class="text-2xl font-bold text-white my-2">${escapeHtml(fmt(kpi.current, kpi.format))}</p>
                        <p class="text-sm ${colorClass}">${variation > 0 ? '+' : ''}${escapeHtml(formatPercentage(variation, 1))} vs Média</p>
                        <p class="text-xs text-slate-500">Média: ${escapeHtml(fmt(kpi.history, kpi.format))}</p>
                    </div>
                `;
            }).join('');
        }

        function renderComparisonCharts(chartsData) {
            // Weekly Chart
            if (comparisonChartType === 'weekly') {
                document.getElementById('monthlyComparisonChartContainer').classList.add('hidden');
                document.getElementById('weeklyComparisonChartContainer').classList.remove('hidden');

                createChart('weeklyComparisonChart', 'line',
                    chartsData.weeklyCurrent.map((_, i) => `Semana ${i+1}`),
                    [
                        { label: 'Mês Atual', data: chartsData.weeklyCurrent, borderColor: '#E94356', backgroundColor: '#E94356', tension: 0.4, isCurrent: true },
                        { label: 'Média Histórica', data: chartsData.weeklyHistory, borderColor: '#6488B3', backgroundColor: '#6488B3', tension: 0.4, isPrevious: true }
                    ]
                );
            } else {
                // Monthly Chart
                document.getElementById('weeklyComparisonChartContainer').classList.add('hidden');
                document.getElementById('monthlyComparisonChartContainer').classList.remove('hidden');

                const labels = chartsData.monthlyData.map(d => d.label);
                const isFat = comparisonMonthlyMetric === 'faturamento';
                const values = chartsData.monthlyData.map(d => isFat ? d.fat : d.clients);

                createChart('monthlyComparisonChart', 'bar', labels, [{
                    label: isFat ? 'Faturamento' : 'Clientes',
                    data: values,
                    backgroundColor: '#E94356'
                }]);
            }

            // Daily Chart
            if (chartsData.dailyData && chartsData.dailyData.datasets.length > 0) {
                createChart('dailyWeeklyComparisonChart', 'bar',
                    chartsData.dailyData.labels,
                    chartsData.dailyData.datasets
                );
            } else {
                showNoDataMessage('dailyWeeklyComparisonChart', 'Sem dados diários disponíveis');
            }
        }

        // Refactored to use declarative template literals and innerHTML instead of verbose document.createElement logic.
        // This improves readability, maintainability, and significantly reduces code size while preserving XSS safety via escapeHtml.
        function renderSupervisorTable(data) {
            const tbody = document.getElementById('supervisorComparisonTableBody');
            if (!tbody) return;

            tbody.innerHTML = Object.entries(data).map(([sup, vals]) => {
                const variation = calcVariation(vals.current, vals.history);
                const colorClass = variation > 0 ? 'text-green-400' : 'text-red-400';
                return `
                    <tr class="hover:bg-white/10">
                        <td class="px-4 py-2">${escapeHtml(sup)}</td>
                        <td class="px-4 py-2 text-right">${escapeHtml(formatCurrency(vals.history))}</td>
                        <td class="px-4 py-2 text-right">${escapeHtml(formatCurrency(vals.current))}</td>
                        <td class="px-4 py-2 text-right ${colorClass}">${escapeHtml(formatPercentage(variation, 2))}</td>
                    </tr>
                `;
            }).join('');
        }
// --- INOVACOES VIEW LOGIC ---
let innovationsChart = null;
let currentInnovationsFilters = {};

async function updateInnovationsMonthView() {
    window.showDashboardLoading('innovations-month-view');

    const anoSelect = document.getElementById('innovations-ano-filter');
    const mesSelect = document.getElementById('innovations-mes-filter');

    const mappedRedes = innovationsSelectedRedes.map(r => {
        if (r === 'C/ REDE') return 'com_ramo';
        if (r === 'S/ REDE') return 'sem_ramo';
        return r;
    });

    const filters = {
        p_ano: anoSelect ? (anoSelect.value === 'todos' ? null : anoSelect.value) : null,
        p_mes: mesSelect ? (mesSelect.value === '' ? null : mesSelect.value) : null,
        p_cidade: innovationsSelectedCidades,
        p_filial: innovationsSelectedFiliais,
        p_supervisor: innovationsSelectedSupervisors,
        p_vendedor: innovationsSelectedVendedores,
        p_rede: mappedRedes,
        p_tipovenda: innovationsSelectedTiposVenda,
        p_categoria_inovacao: innovationsSelectedCategorias
    };

    // Replace empty arrays with null to avoid PostgREST overloading resolution issues
    const rpcFilters = {
        p_ano: filters.p_ano ? String(filters.p_ano) : null,
        p_mes: filters.p_mes ? String(filters.p_mes) : null,
        p_filial: filters.p_filial.length ? filters.p_filial : null,
        p_cidade: filters.p_cidade.length ? filters.p_cidade : null,
        p_supervisor: filters.p_supervisor.length ? filters.p_supervisor : null,
        p_vendedor: filters.p_vendedor.length ? filters.p_vendedor : null,
        p_rede: filters.p_rede.length ? filters.p_rede : null,
        p_tipovenda: filters.p_tipovenda.length ? filters.p_tipovenda : null,
        p_categoria_inovacao: filters.p_categoria_inovacao && filters.p_categoria_inovacao.length ? filters.p_categoria_inovacao[0] : null // Categoria Inovacao was a text param
    };

    const cacheKey = generateCacheKey('innovations_view_data', rpcFilters);
    let data = null;

    try {
        const cachedEntry = await getFromCache(cacheKey);
        if (cachedEntry && cachedEntry.data) {
            AppLog.log('Serving Innovations View from Cache');
            data = cachedEntry.data;
        }
    } catch (e) { AppLog.warn('Cache error:', e); }

    if (!data) {
        try {
            const { data: rpcData, error } = await supabase.rpc('get_innovations_data', rpcFilters);

            if (error) {
                AppLog.error('Error fetching innovations:', error);
                window.hideDashboardLoading('innovations-month-view');
                return;
            }
            data = rpcData;
            saveToCache(cacheKey, data);
        } catch (err) {
            AppLog.error('Exception fetching innovations:', err);
            window.hideDashboardLoading('innovations-month-view');
            return;
        }
    }

    try {
        // Tira o peso da renderização síncrona, desdobrando o frontend.
        requestAnimationFrame(() => {
            renderInnovationsKPIs(data);
            renderInnovationsChart(data);

            // Renderiza a tabela depois que o gráfico e os números grandes acendem
            setTimeout(() => {
                try {
                    renderInnovationsTable(data);
                } catch(e) {
                    AppLog.error('Error in table:', e);
                } finally {
                    window.hideDashboardLoading('innovations-month-view');
                }
            }, 10);
        });
    } catch (err) {
        AppLog.error('Error rendering innovations:', err);
        window.hideDashboardLoading('innovations-month-view');
    }
}

function renderInnovationsKPIs(data) {
    if (!data) return;

    // We use data.kpi_clients_attended for new penetration math if available, fallback to active_clients
    const activeClients = data.active_clients || 0;

    // The base is kpi_clients_base (total clients in the database applying filters)
    const baseClients = data.kpi_clients_base || 0;

    // Total Clients (Base Total)
    updateEl('innovations-month-active-clients-kpi', formatNumber(baseClients, 0));

    // Calculate Best Coverage & Avg Per Client
    let bestCategory = null;
    let maxCoverage = -1;
    let maxCoverageCount = 0;
    let bestAvgPerClient = 0;

    const categories = data.categories || [];
    let totalSelectionPos = 0;

    categories.forEach(cat => {
        let cov = activeClients > 0 ? (cat.pos_current / activeClients) * 100 : 0;
        if (cov > maxCoverage) {
            maxCoverage = cov;
            bestCategory = cat.name;
            maxCoverageCount = cat.pos_current;
            // distinct_clients_current comes from the new SQL aggregation
            let distClients = cat.distinct_clients_current || 1;
            let prodSum = cat.products_pos_sum_current || cat.pos_current;
            bestAvgPerClient = (prodSum / distClients);
            if(cat.pos_current === 0) bestAvgPerClient = 0;
        }
        totalSelectionPos += cat.pos_current;
    });

    const topCovKpi = document.getElementById('innovations-month-top-coverage-kpi');
    const topCovCount = document.getElementById('innovations-month-top-coverage-count-kpi');
    const topCovValue = document.getElementById('innovations-month-top-coverage-value-kpi');
    updateEl('innovations-month-top-coverage-title', bestCategory || 'N/A');
    updateEl('innovations-month-top-coverage-label', 'Melhor Categoria');
    
    // Changing the count label to the calculated average
    if (topCovKpi) topCovKpi.textContent = bestAvgPerClient > 0 ? bestAvgPerClient.toFixed(2) : '0.00';
    if (topCovCount) topCovCount.textContent = 'Média Produtos';
    
    if (topCovValue) topCovValue.textContent = '';

    // Selection Percent
    const selCovValue = document.getElementById('innovations-month-selection-coverage-value-kpi');
    let selPercent = 0;

    // Check if we have the new direct counts
    if (data.kpi_innovations_attended !== undefined && data.kpi_clients_attended !== undefined) {
        selPercent = data.kpi_clients_attended > 0 ? (data.kpi_innovations_attended / data.kpi_clients_attended) * 100 : 0;
    } else {
        // Fallback logic
        selPercent = activeClients > 0 ? (totalSelectionPos / (activeClients * (categories.length > 0 ? categories.length : 1))) * 100 : 0;
    }
    if (selCovValue) selCovValue.textContent = formatPercentage(selPercent, 2);

    // Selection Count
    const selCovCount = document.getElementById('innovations-month-selection-coverage-count-kpi');
    if (selCovCount) {
        if (data.kpi_innovations_attended !== undefined && data.kpi_clients_attended !== undefined) {
            selCovCount.textContent = `${data.kpi_innovations_attended} de ${data.kpi_clients_attended}`;
        } else {
            selCovCount.textContent = totalSelectionPos + ' de ' + (activeClients * categories.length);
        }
    }
}

function renderInnovationsChart(data) {
    const ctx = document.getElementById('innovations-month-chartContainer');
    if (!ctx || !data || !data.categories) return;

    if (innovationsChart) {
        innovationsChart.destroy();
    }

    const categories = data.categories.sort((a,b) => b.pos_current - a.pos_current);

    const labels = categories.map(c => c.name);

    // Calcular % usando a Base Atendida (positivação geral) dinâmica de cada mês específico
    const baseCurrent = data.attended_current || 1;
    const baseM1 = data.attended_prev_m1 || 1;
    const baseM2 = data.attended_prev_m2 || 1;
    const baseM3 = data.attended_prev_m3 || 1;

    const currentData = categories.map(c => ((c.pos_current / baseCurrent) * 100).toFixed(1));
    const prevM1Data = categories.map(c => ((c.pos_prev_m1 / baseM1) * 100).toFixed(1));
    const prevM2Data = categories.map(c => ((c.pos_prev_m2 / baseM2) * 100).toFixed(1));
    const prevM3Data = categories.map(c => ((c.pos_prev_m3 / baseM3) * 100).toFixed(1));

    // Get month labels based on the selected target date in the filters
    const yearFilter = document.getElementById('innovations-ano-filter')?.value;
    const monthFilter = document.getElementById('innovations-mes-filter')?.value;

    let targetDate = new Date();
    if(yearFilter && yearFilter !== 'todos' && monthFilter) {
        targetDate = new Date(yearFilter, monthFilter - 1, 1);
    }

    const monthNames = MONTHS_PT_SHORT;

    const getMonthName = (date, subtractMonths) => {
        let d = new Date(date);
        d.setMonth(d.getMonth() - subtractMonths);
        return monthNames[d.getMonth()];
    };

    const labelCurrent = getMonthName(targetDate, 0);
    const labelM1 = getMonthName(targetDate, 1);
    const labelM2 = getMonthName(targetDate, 2);
    const labelM3 = getMonthName(targetDate, 3);

    innovationsChart = new Chart(ctx, {
        plugins: [ChartDataLabels],
        type: 'bar',
        data: {
            labels: labels,
                                                datasets: [
                {
                    label: labelM3,
                    data: prevM3Data,
                    backgroundColor: '#6488B3',
                    borderSkipped: 'bottom',
                    borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 }
                },
                {
                    label: labelM2,
                    data: prevM2Data,
                    backgroundColor: '#E94356',
                    borderSkipped: 'bottom',
                    borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 }
                },
                {
                    label: labelM1,
                    data: prevM1Data,
                    backgroundColor: '#316a9a',
                    borderSkipped: 'bottom',
                    borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 }
                },
                {
                    label: labelCurrent + ' (Mês Atual)',
                    data: currentData,
                    backgroundColor: '#D9E6FA',
                    borderSkipped: 'bottom',
                    borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 }
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'top',
                    labels: {
                        color: '#94a3b8',
                        font: { size: 10 }
                    }
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            return context.dataset.label + ': ' + context.parsed.y + '%';
                        }
                    }
                },
                datalabels: {
                    display: function(context) {
                        return context.dataset.data[context.dataIndex] > 0;
                    },
                    color: '#fff',
                    font: { weight: 'bold', size: 10 },
                    anchor: 'end',
                    align: 'top',
                    offset: 2,
                    formatter: function(value) {
                        return value + '%';
                    }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94a3b8', font: { size: 10 }, callback: function(value) { return value + '%'; } }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 10, weight: 'bold' } }
                }
            }
        }
    });
}

// Make global to be accessible by inline onclick handler
window.toggleInnovationRow = function(safeId) {
    const childRows = document.querySelectorAll(`.innovations-child-${safeId}`);
    const icon = document.getElementById(`icon-innovations-${safeId}`);
    
    if (childRows.length === 0) return;
    
    const isHidden = childRows[0].classList.contains('hidden');
    
    childRows.forEach(row => {
        if (isHidden) {
            row.classList.remove('hidden');
        } else {
            row.classList.add('hidden');
        }
    });
    
    if (icon) {
        if (isHidden) {
            // Expand (Minus icon)
            icon.innerHTML = '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 12H4"></path>';
        } else {
            // Collapse (Plus icon)
            icon.innerHTML = '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6"></path>';
        }
    }
};

window.renderInnovationsTable = function(data) {
    const tbody = document.getElementById('innovations-month-table-body');
    if (!tbody || !data || !data.categories) return;

    let html = '';
    
    // Use dynamic period-specific attended bases instead of a fixed 12m active base
    // Fallback to 1 to prevent division by zero
    const attCurrent = data.attended_current || 1;
    const attPrevYear = data.attended_prev_year || 1;
    const attPrevM1 = data.attended_prev_m1 || 1;
    const attAvg12m = data.attended_12m > 0 ? (data.attended_12m / 3.0) : 1; 

    // Pre-group products by category for O(N+M) performance
    const productsByCategory = new Map();
    if (data.products && Array.isArray(data.products)) {
        for (const p of data.products) {
            if (!productsByCategory.has(p.category)) {
                productsByCategory.set(p.category, []);
            }
            productsByCategory.get(p.category).push(p);
        }
    }

    data.categories.forEach((cat, idx) => {
        let catPosAtual = Math.round(cat.pos_current || 0);
        let catPosPrevYear = Math.round(cat.pos_prev_year || 0);
        let catPosPrevM1 = Math.round(cat.pos_prev_m1 || 0);
        let catPosAvg12m = Math.round(cat.pos_avg_12m || 0);
        let catEstoque = Math.round(cat.estoque_current || 0);
        
        let varPercent = calcVariation(cat.pos_current, cat.pos_prev_m1).toFixed(1);
        let varColor = varPercent >= 0 ? 'text-green-400' : 'text-red-400';
        
        const safeId = cat.name.replace(/[^a-zA-Z0-9]/g, '_');

        // Category Row (Parent)
        html += `
            <tr class="hover:bg-white/10/30 transition-colors cursor-pointer bg-slate-800/30" onclick="toggleInnovationRow('${safeId}')">
                <td class="px-4 py-4 text-white font-bold whitespace-normal flex items-center gap-2">
                    <svg id="icon-innovations-${safeId}" class="w-4 h-4 text-orange-500 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6"></path></svg>
                    ${escapeHtml(cat.name)}
                </td>
                <td class="px-4 py-4 text-slate-400 text-xs italic"></td>
                <td class="px-4 py-4 text-center font-bold text-white">${escapeHtml(catEstoque)} cx</td>
                <td class="px-4 py-4 text-center text-slate-400">${escapeHtml(catPosAvg12m)}</td>
                <td class="px-4 py-4 text-center text-slate-400">${escapeHtml(catPosPrevYear)}</td>
                <td class="px-4 py-4 text-center text-slate-400">${escapeHtml(catPosPrevM1)}</td>
                <td class="px-4 py-4 text-center font-bold text-white">${escapeHtml(catPosAtual)}</td>
                <td class="px-4 py-4 text-center ${escapeHtml(varColor)} font-bold">${escapeHtml(varPercent)}%</td>
            </tr>
        `;

        // Product Rows (Children)
        const productsInCat = productsByCategory.get(cat.name) || [];
        productsInCat.forEach(p => {
            let posAtual = Math.round(p.pos_current || 0);
            let posPrevYear = Math.round(p.pos_prev_year || 0);
            let posPrevM1 = Math.round(p.pos_prev_m1 || 0);
            let posAvg12m = Math.round(p.pos_avg_12m || 0);
            let pEstoque = Math.round(p.estoque_current || 0);
            
            let pVarPercent = calcVariation(p.pos_current, p.pos_prev_m1).toFixed(1);
            let pVarColor = pVarPercent >= 0 ? 'text-green-400' : 'text-red-400';

            html += `
                <tr class="hover:bg-white/10/30 transition-colors hidden innovations-child-${safeId}">
                    <td class="px-4 py-4 pl-10 text-slate-400 text-xs flex items-center gap-2">
                        <svg class="w-3 h-3 text-slate-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
                    </td>
                    <td class="px-4 py-4 text-slate-300 text-xs">${escapeHtml(p.code)} - ${escapeHtml(p.name)}</td>
                    <td class="px-4 py-4 text-center font-medium text-slate-300">${escapeHtml(pEstoque)} cx</td>
                    <td class="px-4 py-4 text-center text-slate-500">${escapeHtml(posAvg12m)}</td>
                    <td class="px-4 py-4 text-center text-slate-500">${escapeHtml(posPrevYear)}</td>
                    <td class="px-4 py-4 text-center text-slate-500">${escapeHtml(posPrevM1)}</td>
                    <td class="px-4 py-4 text-center font-medium text-slate-300">${escapeHtml(posAtual)}</td>
                    <td class="px-4 py-4 text-center ${escapeHtml(pVarColor)} text-xs font-bold">${escapeHtml(pVarPercent)}%</td>
                </tr>
            `;
        });
    });

    if (data.categories.length === 0) {
        html = renderTableEmptyState('8', 'Nenhum dado encontrado para os filtros selecionados.', false, 'p-4');
    }

    tbody.innerHTML = html;
};

// Helper para pegar valor de inputs (pode precisar ajuste dependendo de como voce estruturou os selects)
function getSelectedValues(id) {
    const el = document.getElementById(id);
    if (!el) return [];
    if (el.tagName === 'SELECT') {
        return Array.from(el.selectedOptions).map(o => o.value);
    }
    if (el.tagName === 'INPUT' && el.type === 'hidden') {
         return el.value ? [el.value] : [];
    }

    // Suporte para o dropdown customizado
    const tagsContainer = el.querySelector('.flex.flex-wrap.gap-1.items-center');
    if (tagsContainer) {
        const values = [];
        tagsContainer.querySelectorAll('.px-2.py-0\\.5').forEach(tag => {
            const text = tag.textContent.trim().replace('×', '').trim();
            if (text && text !== 'Todos') values.push(text);
        });
        return values.length > 0 ? values : [];
    }

    // Tentativa generica caso seja input text
    if (el.tagName === 'INPUT' && el.type === 'text') {
        return el.value ? [el.value] : [];
    }

    // Se é um wrapper, verifica se tem um select dentro
    const selectInside = el.querySelector('select');
    if (selectInside) {
        return Array.from(selectInside.selectedOptions).map(o => o.value);
    }

    return [];
}

// Global Filter Setup for new pages
let innovationsSelectedSupervisors = [];
let innovationsSelectedVendedores = [];
let innovationsSelectedCidades = [];
let innovationsSelectedTiposVenda = [];
let innovationsSelectedRedes = [];
let innovationsSelectedFiliais = [];
let innovationsSelectedCategorias = [];

// DOM Elements
const innovationsSupervisorFilterBtn = document.getElementById('innovations-supervisor-filter-btn');
const innovationsSupervisorFilterDropdown = document.getElementById('innovations-supervisor-filter-dropdown');
const innovationsVendedorFilterBtn = document.getElementById('innovations-vendedor-filter-btn');
const innovationsVendedorFilterDropdown = document.getElementById('innovations-vendedor-filter-dropdown');
const innovationsVendedorFilterList = document.getElementById('innovations-vendedor-filter-list');
const innovationsVendedorFilterSearch = document.getElementById('innovations-vendedor-filter-search');
const innovationsCidadeFilterBtn = document.getElementById('innovations-cidade-filter-btn');
const innovationsCidadeFilterDropdown = document.getElementById('innovations-cidade-filter-dropdown');
const innovationsCidadeFilterList = document.getElementById('innovations-cidade-filter-list');
const innovationsCidadeFilterSearch = document.getElementById('innovations-cidade-filter-search');
const innovationsTipovendaFilterBtn = document.getElementById('innovations-tipovenda-filter-btn');
const innovationsTipovendaFilterDropdown = document.getElementById('innovations-tipovenda-filter-dropdown');
const innovationsRedeFilterBtn = document.getElementById('innovations-rede-filter-btn');
const innovationsRedeFilterDropdown = document.getElementById('innovations-rede-filter-dropdown');
const innovationsRedeFilterList = document.getElementById('innovations-rede-filter-list');
const innovationsRedeFilterSearch = document.getElementById('innovations-rede-filter-search');
const innovationsFilialFilterBtn = document.getElementById('innovations-filial-filter-btn');
const innovationsFilialFilterDropdown = document.getElementById('innovations-filial-filter-dropdown');
const innovationsCategoriaFilterBtn = document.getElementById('innovations-categoria-filter-btn');
const innovationsCategoriaFilterDropdown = document.getElementById('innovations-categoria-filter-dropdown');

// Filter change handler
const handleInnovationsFilterChange = () => {
    updateInnovationsMonthView();
};

document.addEventListener('click', (e) => {
    const dropdowns = [
        innovationsSupervisorFilterDropdown, innovationsVendedorFilterDropdown,
        innovationsCidadeFilterDropdown, innovationsTipovendaFilterDropdown,
        innovationsRedeFilterDropdown, innovationsFilialFilterDropdown,
        innovationsCategoriaFilterDropdown
    ];
    const btns = [
        innovationsSupervisorFilterBtn, innovationsVendedorFilterBtn,
        innovationsCidadeFilterBtn, innovationsTipovendaFilterBtn,
        innovationsRedeFilterBtn, innovationsFilialFilterBtn,
        innovationsCategoriaFilterBtn
    ];
    let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);

    if (anyClosed && innovationsMonthView && !innovationsMonthView.classList.contains('hidden')) {
        handleInnovationsFilterChange();
    }
});


const setupInnovationsFilters = async () => {
    if (isInnovationsInitialized) return;

    window.showDashboardLoading('innovations-month-view');

    const filters = {
        p_ano: null,
        p_mes: null,
        p_filial: [],
        p_cidade: [],
        p_supervisor: [],
        p_vendedor: [],
        p_fornecedor: [],
        p_tipovenda: [],
        p_rede: [],
        p_categoria: []
    };

    const cacheKey = generateCacheKey('dashboard_filters', filters);
    let filterData = null;

    try {
        const cachedEntry = await getFromCache(cacheKey);
        if (cachedEntry && cachedEntry.data) {
            AppLog.log('Serving Innovations Filters from Cache');
            filterData = cachedEntry.data;
        }
    } catch (e) { AppLog.warn('Cache error:', e); }

    if (!filterData) {
        const { data } = await supabase.rpc('get_dashboard_filters', filters);
        filterData = data;
        if (filterData) saveToCache(cacheKey, filterData);
    }

    if (!filterData) {
        window.hideDashboardLoading('innovations-month-view');
        return;
    }

    // Load Ano and Mes
    const anoSelect = document.getElementById('innovations-ano-filter');
    const mesSelect = document.getElementById('innovations-mes-filter');
    
    await fetchLastSalesDate();
    let refLastSalesDate = null;
        try {
            if (typeof lastSalesDate !== 'undefined') refLastSalesDate = lastSalesDate;
            else if (window.lastSalesDate) refLastSalesDate = window.lastSalesDate;
        } catch(e) {}
        
        if (!refLastSalesDate) {
            if (typeof fetchLastSalesDate === 'function') {
                refLastSalesDate = await fetchLastSalesDate();
            } else if (typeof window.fetchLastSalesDate === 'function') {
                refLastSalesDate = await window.fetchLastSalesDate();
            }
        }
        const { currentYear, currentMonth } = typeof getDefaultFilterDates === 'function' ? getDefaultFilterDates(refLastSalesDate) : {currentYear: new Date().getFullYear(), currentMonth: new Date().getMonth() + 1};

    if (anoSelect && filterData.anos) {
        // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
        anoSelect.innerHTML = generateYearOptionsHtml(filterData.anos);

        // Initial filter values
        let hasYear = Array.from(anoSelect.options).some(opt => opt.value === currentYear);
        anoSelect.value = hasYear ? currentYear : 'todos';

        enhanceSelectToCustomDropdown(anoSelect);
        anoSelect.addEventListener('change', handleInnovationsFilterChange);
    }
    
    if (mesSelect) {
        mesSelect.innerHTML = generateMonthOptionsHtml('Todos', '', true);

        // Initial filter value
        mesSelect.value = currentMonth;
            mesSelect.dispatchEvent(new Event('change', { bubbles: true }));

        enhanceSelectToCustomDropdown(mesSelect);
        mesSelect.addEventListener('change', handleInnovationsFilterChange);
    }

    // Load Multi-Selects using standard CityMultiSelect pattern
    window.setupDefaultMultiSelect(innovationsSupervisorFilterBtn, innovationsSupervisorFilterDropdown, innovationsSupervisorFilterDropdown, filterData.supervisors, innovationsSelectedSupervisors);
    window.setupDefaultMultiSelect(innovationsVendedorFilterBtn, innovationsVendedorFilterDropdown, innovationsVendedorFilterList, filterData.vendedores, innovationsSelectedVendedores, innovationsVendedorFilterSearch);
    window.setupDefaultMultiSelect(innovationsCidadeFilterBtn, innovationsCidadeFilterDropdown, innovationsCidadeFilterList, filterData.cidades, innovationsSelectedCidades, innovationsCidadeFilterSearch);
    window.setupDefaultMultiSelect(innovationsTipovendaFilterBtn, innovationsTipovendaFilterDropdown, innovationsTipovendaFilterDropdown, filterData.tipos_venda, innovationsSelectedTiposVenda);
    
    const redes = ['C/ REDE', 'S/ REDE', ...(filterData.redes || [])];
    window.setupDefaultMultiSelect(innovationsRedeFilterBtn, innovationsRedeFilterDropdown, innovationsRedeFilterList, redes, innovationsSelectedRedes, innovationsRedeFilterSearch);
    
    window.setupDefaultMultiSelect(innovationsFilialFilterBtn, innovationsFilialFilterDropdown, innovationsFilialFilterDropdown, filterData.filiais, innovationsSelectedFiliais);

    // Load Inovações Categories
    try {
        const { data: inovacData } = await supabase.from('data_innovations').select('inovacoes').order('inovacoes', { ascending: true });
        if (inovacData) {
            const uniqueInovacoes = [...new Set(inovacData.map(i => i.inovacoes).filter(i => i))];
            window.setupDefaultMultiSelect(innovationsCategoriaFilterBtn, innovationsCategoriaFilterDropdown, innovationsCategoriaFilterDropdown, uniqueInovacoes, innovationsSelectedCategorias);
        }
    } catch (e) {
        AppLog.error("Error loading inovacoes categories", e);
    }
    
    const lpSupervisorBtn = document.getElementById("lp-supervisor-filter-btn");
    const lpSupervisorDropdown = document.getElementById("lp-supervisor-filter-dropdown");
    if (lpSupervisorBtn) window.setupDefaultMultiSelect(lpSupervisorBtn, lpSupervisorDropdown, lpSupervisorDropdown, filterData.supervisors, lpSelectedSupervisors);

    const lpVendedorBtn = document.getElementById("lp-vendedor-filter-btn");
    const lpVendedorDropdown = document.getElementById("lp-vendedor-filter-dropdown");
    const lpVendedorList = document.getElementById("lp-vendedor-filter-list");
    const lpVendedorSearch = document.getElementById("lp-vendedor-filter-search");
    if (lpVendedorBtn) window.setupDefaultMultiSelect(lpVendedorBtn, lpVendedorDropdown, lpVendedorList, filterData.vendedores, lpSelectedVendedores, lpVendedorSearch);

    const lpRedeBtn = document.getElementById("lp-rede-filter-btn");
    const lpRedeDropdown = document.getElementById("lp-rede-filter-dropdown");
    const lpRedeList = document.getElementById("lp-rede-filter-list");
    const lpRedeSearch = document.getElementById("lp-rede-filter-search");
    const lpRedesArray = ['C/ REDE', 'S/ REDE', ...(filterData.redes || [])];
    if (lpRedeBtn) window.setupDefaultMultiSelect(lpRedeBtn, lpRedeDropdown, lpRedeList, lpRedesArray, lpSelectedRedes, lpRedeSearch);

    const lpCidadeBtn = document.getElementById("lp-cidade-filter-btn");
    const lpCidadeDropdown = document.getElementById("lp-cidade-filter-dropdown");
    const lpCidadeList = document.getElementById("lp-cidade-filter-list");
    const lpCidadeSearch = document.getElementById("lp-cidade-filter-search");
    if (lpCidadeBtn) window.setupDefaultMultiSelect(lpCidadeBtn, lpCidadeDropdown, lpCidadeList, filterData.cidades, lpSelectedCidades, lpCidadeSearch);

    // Actually we need to call setupDefaultMultiSelect on wrappers if possible...
    // wait, for Supervisor/Vendedor/Rede the wrappers are handled differently inside updateLojaPerfeitaFilters ?
    // let's check how the others are initialized.
    

    isInnovationsInitialized = true;
};

// Listen for view load
document.addEventListener('DOMContentLoaded', () => {
    // Add setup on tab click or initially if those tabs are visible
});
// --- LOJA PERFEITA VIEW LOGIC ---
let lpSelectedClient = null; // To hold the specific selected client code
let lpTableData = []; // Store data for pagination
let lpOriginalTableData = []; // Store original unfiltered data
let lpCurrentColorFilter = null; // 'green', 'yellow', 'red' or null
let lpCurrentPage = 1;
const lpRowsPerPage = 50;

let lpFilterDebounce;

async function loadLojaPerfeitaFilters(forceClear = false) {
    const anoSelect = document.getElementById('lp-ano-filter');
    const mesSelect = document.getElementById('lp-mes-filter');

    if(typeof fetchLastSalesDate === 'function') await fetchLastSalesDate();
    let refLastSalesDate = null;
        try {
            if (typeof lastSalesDate !== 'undefined') refLastSalesDate = lastSalesDate;
            else if (window.lastSalesDate) refLastSalesDate = window.lastSalesDate;
        } catch(e) {}
        
        if (!refLastSalesDate) {
            if (typeof fetchLastSalesDate === 'function') {
                refLastSalesDate = await fetchLastSalesDate();
            } else if (typeof window.fetchLastSalesDate === 'function') {
                refLastSalesDate = await window.fetchLastSalesDate();
            }
        }
        const { currentYear, currentMonth } = typeof getDefaultFilterDates === 'function' ? getDefaultFilterDates(refLastSalesDate) : {currentYear: new Date().getFullYear(), currentMonth: new Date().getMonth() + 1};

    // Fetch available years from Loja Perfeita, or fallback to global years
    const { data: lpYears } = await supabase.from('data_nota_perfeita').select('ano').order('ano', {ascending: false});
    const uniqueYears = lpYears ? [...new Set(lpYears.map(y => y.ano).filter(Boolean))] : [new Date().getFullYear()];

    if (anoSelect) {
        anoSelect.innerHTML = generateYearOptionsHtml(uniqueYears);
        let hasYear = Array.from(anoSelect.options).some(opt => opt.value === currentYear);
        anoSelect.value = hasYear ? currentYear : (uniqueYears.length > 0 ? uniqueYears[0] : new Date().getFullYear().toString());
        if(typeof window.enhanceSelectToCustomDropdown === 'function') window.enhanceSelectToCustomDropdown(anoSelect);
        anoSelect.addEventListener('change', updateLojaPerfeitaView);
    }

    if (mesSelect) {
        mesSelect.innerHTML = generateMonthOptionsHtml('Todos', 'todos', true);
        mesSelect.value = currentMonth;
        if(typeof window.enhanceSelectToCustomDropdown === 'function') window.enhanceSelectToCustomDropdown(mesSelect);
        mesSelect.addEventListener('change', updateLojaPerfeitaView);
    }


    const filters = {

        p_ano: null,

        p_mes: null,

        p_filial: forceClear ? [] : lpSelectedFiliais,

        p_cidade: forceClear ? [] : lpSelectedCidades,

        p_supervisor: forceClear ? [] : lpSelectedSupervisors,

        p_vendedor: forceClear ? [] : lpSelectedVendedores,

        p_fornecedor: [],

        p_tipovenda: [],

        p_rede: forceClear ? [] : lpSelectedRedes,

        p_categoria: []

    };



    try {

        const { data: filterData, error } = await supabase.rpc('get_dashboard_filters', filters);

        if (error) {

            AppLog.error('Error fetching Loja Perfeita filters:', error);

            return;

        }

        if (!filterData) return;



        const lpFilialBtn = document.getElementById("lp-filial-filter-btn");
        const lpFilialDropdown = document.getElementById("lp-filial-filter-dropdown");
        if (lpFilialBtn) window.setupDefaultMultiSelect(lpFilialBtn, lpFilialDropdown, lpFilialDropdown, filterData.filiais, lpSelectedFiliais);

        const lpSupervisorBtn = document.getElementById("lp-supervisor-filter-btn");

        const lpSupervisorDropdown = document.getElementById("lp-supervisor-filter-dropdown");

        if (lpSupervisorBtn) window.setupDefaultMultiSelect(lpSupervisorBtn, lpSupervisorDropdown, lpSupervisorDropdown, filterData.supervisors, lpSelectedSupervisors);



        const lpVendedorBtn = document.getElementById("lp-vendedor-filter-btn");

        const lpVendedorDropdown = document.getElementById("lp-vendedor-filter-dropdown");

        const lpVendedorList = document.getElementById("lp-vendedor-filter-list");

        const lpVendedorSearch = document.getElementById("lp-vendedor-filter-search");

        if (lpVendedorBtn) window.setupDefaultMultiSelect(lpVendedorBtn, lpVendedorDropdown, lpVendedorList, filterData.vendedores, lpSelectedVendedores, lpVendedorSearch);



        const lpRedeBtn = document.getElementById("lp-rede-filter-btn");

        const lpRedeDropdown = document.getElementById("lp-rede-filter-dropdown");

        const lpRedeList = document.getElementById("lp-rede-filter-list");

        const lpRedeSearch = document.getElementById("lp-rede-filter-search");

        const lpRedesArray = ['C/ REDE', 'S/ REDE', ...(filterData.redes || [])];

        if (lpRedeBtn) window.setupDefaultMultiSelect(lpRedeBtn, lpRedeDropdown, lpRedeList, lpRedesArray, lpSelectedRedes, lpRedeSearch);

        const lpPesquisadorBtn = document.getElementById("lp-pesquisador-filter-btn");
        const lpPesquisadorDropdown = document.getElementById("lp-pesquisador-filter-dropdown");
        const lpPesquisadorList = document.getElementById("lp-pesquisador-filter-list");
        const lpPesquisadorSearch = document.getElementById("lp-pesquisador-filter-search");
        if (lpPesquisadorBtn) window.setupDefaultMultiSelect(lpPesquisadorBtn, lpPesquisadorDropdown, lpPesquisadorList, filterData.pesquisadores || [], lpSelectedPesquisadores, lpPesquisadorSearch);



        const lpCidadeBtn = document.getElementById("lp-cidade-filter-btn");

        const lpCidadeDropdown = document.getElementById("lp-cidade-filter-dropdown");

        const lpCidadeList = document.getElementById("lp-cidade-filter-list");

        const lpCidadeSearch = document.getElementById("lp-cidade-filter-search");

        if (lpCidadeBtn) window.setupDefaultMultiSelect(lpCidadeBtn, lpCidadeDropdown, lpCidadeList, filterData.cidades, lpSelectedCidades, lpCidadeSearch);



    } catch (err) {

        AppLog.error('Exception fetching Loja Perfeita filters:', err);

    }

}


const handleLojaPerfeitaFilterChange = () => {
    clearTimeout(lpFilterDebounce);
    lpFilterDebounce = setTimeout(() => {
        loadLojaPerfeitaFilters();
    }, 300);

    updateLojaPerfeitaView();
};

document.addEventListener('click', (e) => {
    const dropdowns = [
        document.getElementById('lp-filial-filter-dropdown'),
        document.getElementById('lp-supervisor-filter-dropdown'),
        document.getElementById('lp-vendedor-filter-dropdown'),
        document.getElementById('lp-rede-filter-dropdown'),
        document.getElementById('lp-cidade-filter-dropdown'),
        document.getElementById('lp-pesquisador-filter-dropdown')
    ];
    const btns = [
        document.getElementById('lp-filial-filter-btn'),
        document.getElementById('lp-supervisor-filter-btn'),
        document.getElementById('lp-vendedor-filter-btn'),
        document.getElementById('lp-rede-filter-btn'),
        document.getElementById('lp-cidade-filter-btn'),
        document.getElementById('lp-pesquisador-filter-btn')
    ];
    let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);

    if (anyClosed) {
        handleLojaPerfeitaFilterChange();
    }
});


function setupLpClientSearchAutocomplete() {
    const input = document.getElementById('lp-cliente-search-input');
    const dropdown = document.getElementById('lp-cliente-search-dropdown');
    const clearBtn = document.getElementById('lp-cliente-search-clear');

    if (!input || !dropdown) return;

    // ⚡ Bolt Optimization: Event delegation for client search autocomplete
    dropdown.addEventListener('click', (e) => {
        const option = e.target.closest('.lp-client-option');
        if (!option) return;

        const cod = option.getAttribute('data-cod');
        const name = option.getAttribute('data-name');

        input.value = `${cod} - ${name}`;
        lpSelectedClient = cod;
        dropdown.classList.add('hidden');
        clearBtn.classList.remove('hidden');
        updateLojaPerfeitaView(); // Trigger update with the new client
    });

    let debounceTimer;

    input.addEventListener('input', (e) => {
        const val = e.target.value;
        if (val.length > 0) {
            clearBtn.classList.remove('hidden');
        } else {
            clearBtn.classList.add('hidden');
        }

        clearTimeout(debounceTimer);
        
        if (val.length < 3) {
            dropdown.innerHTML = '';
            dropdown.classList.add('hidden');
            return;
        }

        debounceTimer = setTimeout(async () => {
            try {
                // Use custom RPC to apply current filters to client search
                const searchParams = {
                    p_search: val,
                    p_filial: lpSelectedFiliais.length > 0 ? lpSelectedFiliais : null,
                    p_cidade: lpSelectedCidades.length > 0 ? lpSelectedCidades : null,
                    p_supervisor: lpSelectedSupervisors.length > 0 ? lpSelectedSupervisors : null,
                    p_vendedor: lpSelectedVendedores.length > 0 ? lpSelectedVendedores : null,
                    p_rede: lpSelectedRedes.length > 0 ? lpSelectedRedes : null,
                    p_pesquisador: lpSelectedPesquisadores && lpSelectedPesquisadores.length > 0 ? lpSelectedPesquisadores : null
                };
                const { data, error } = await supabase.rpc('search_loja_perfeita_clients', searchParams);
                
                if (error) throw error;

                dropdown.innerHTML = '';
                
                if (!data || data.length === 0) {
                    dropdown.innerHTML = '<div class="p-3 text-sm text-slate-400 text-center">Nenhum cliente encontrado</div>';
                    dropdown.classList.remove('hidden');
                    return;
                }

                // ⚡ Bolt Optimization: Use innerHTML and map for faster DOM rendering, combined with event delegation
                dropdown.innerHTML = data.map(item => `
                    <div class="p-3 hover:bg-white/10/50 cursor-pointer border-b border-slate-700/30 last:border-0 transition-colors lp-client-option"
                         data-cod="${escapeHtml(item.codigo_cliente)}"
                         data-name="${escapeHtml(item.razaosocial || item.nomecliente || 'S/ NOME')}">
                        <div class="flex items-start justify-between pointer-events-none">
                            <div class="flex-1 min-w-0">
                                <div class="flex items-center gap-2 mb-1">
                                    <span class="text-xs font-bold text-slate-300 whitespace-nowrap">${escapeHtml(item.codigo_cliente)}</span>
                                    <span class="text-sm font-bold text-white truncate">${escapeHtml(item.razaosocial || item.nomecliente || 'S/ NOME')}</span>
                                </div>
                                <div class="flex items-center gap-2 text-xs text-slate-400">
                                    <span class="truncate uppercase">${escapeHtml(item.cidade || 'N/I')}</span>
                                    <span class="text-slate-600">•</span>
                                    <span class="whitespace-nowrap">${escapeHtml(item.cnpj || 'N/I')}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                `).join('');

                dropdown.classList.remove('hidden');
            } catch (err) {
                AppLog.error("Error fetching client suggestions:", err);
            }
        }, 400); // 400ms debounce
    });

    // Close dropdown when clicking outside
    document.addEventListener('click', (e) => {
        if (!input.contains(e.target) && !dropdown.contains(e.target)) {
            dropdown.classList.add('hidden');
        }
    });

    clearBtn.addEventListener('click', () => {
        input.value = '';
        lpSelectedClient = null;
        clearBtn.classList.add('hidden');
        dropdown.classList.add('hidden');
        updateLojaPerfeitaView();
    });
}


async function updateLojaPerfeitaView() {
    window.showDashboardLoading('loja-perfeita-view');

    const filters = {
        p_cidade: lpSelectedCidades,
        p_filial: lpSelectedFiliais,
        p_supervisor: lpSelectedSupervisors,
        p_vendedor: lpSelectedVendedores,
        p_rede: lpSelectedRedes,
        p_pesquisador: lpSelectedPesquisadores
    };

    const rpcFilters = {
        p_filial: filters.p_filial.length ? filters.p_filial : null,
        p_codcli: lpSelectedClient ? lpSelectedClient : null,
        p_cidade: filters.p_cidade.length ? filters.p_cidade : null,
        p_supervisor: filters.p_supervisor.length ? filters.p_supervisor : null,
        p_vendedor: filters.p_vendedor.length ? filters.p_vendedor : null,
        p_rede: filters.p_rede.length ? filters.p_rede : null,
        p_pesquisador: filters.p_pesquisador.length ? filters.p_pesquisador : null,
        p_ano: document.getElementById('lp-ano-filter')?.value && document.getElementById('lp-ano-filter')?.value !== 'todos' ? parseInt(document.getElementById('lp-ano-filter').value, 10) : null,
        p_mes: document.getElementById('lp-mes-filter')?.value && document.getElementById('lp-mes-filter')?.value !== 'todos' ? parseInt(document.getElementById('lp-mes-filter').value, 10) : null
    };

    try {
        const { data, error } = await supabase.rpc('get_loja_perfeita_data', rpcFilters);

        if (error) {
            AppLog.error('Error fetching Loja Perfeita data:', error);
            window.hideDashboardLoading('loja-perfeita-view');
            return;
        }

        renderLpKPIs(data.kpis);
        renderLpTable(data.clients);
        renderLpEvolutionChart(data.chart_data);

    } catch (err) {
        AppLog.error('Exception fetching Loja Perfeita data:', err);
    } finally {
        window.hideDashboardLoading('loja-perfeita-view');
    }
}

let lpEvolutionChartInstance = null;
function renderLpEvolutionChart(chartData) {
    const container = document.getElementById('lpEvolutionChartContainer');
    if (!container) return;

    // Clear existing
    container.innerHTML = '<canvas id="lpEvolutionCanvas"></canvas>';
    const canvas = document.getElementById('lpEvolutionCanvas');

    if (lpEvolutionChartInstance) {
        lpEvolutionChartInstance.destroy();
    }

    if (!chartData || chartData.length === 0) {
        return;
    }

    const monthInitials = MONTHS_PT_INITIALS;

    // Find max month in data
    let maxMonth = 0;
    chartData.forEach(d => {
        if (d.mes > maxMonth) maxMonth = d.mes;
    });

    // If we have no data, fallback to 12 months, otherwise limit to max month
    const displayMonths = maxMonth > 0 ? maxMonth : 12;
    const labels = monthInitials.slice(0, displayMonths);

    const auditsData = new Array(displayMonths).fill(null);
    const storesData = new Array(displayMonths).fill(null);

    chartData.forEach(row => {
        const mIdx = row.mes - 1;
        if (mIdx >= 0 && mIdx < displayMonths) {
            auditsData[mIdx] = row.total_audits || 0;
            storesData[mIdx] = row.perfect_stores || 0;
        }
    });

    lpEvolutionChartInstance = new Chart(canvas, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Total Auditorias',
                    data: auditsData,
                    borderColor: '#3B82F6', // Blue 500
                    backgroundColor: 'rgba(59, 130, 246, 0.1)',
                    borderWidth: 2,
                    tension: 0.4,
                    fill: true,
                    pointBackgroundColor: '#3B82F6',
                    pointBorderColor: '#1a1c23',
                    pointBorderWidth: 2,
                    pointRadius: 4,
                    pointHoverRadius: 6
                },
                {
                    label: 'Lojas Perfeitas',
                    data: storesData,
                    borderColor: '#22C55E', // Green 500
                    backgroundColor: 'rgba(34, 197, 94, 0.1)',
                    borderWidth: 2,
                    tension: 0.4,
                    fill: true,
                    pointBackgroundColor: '#22C55E',
                    pointBorderColor: '#1a1c23',
                    pointBorderWidth: 2,
                    pointRadius: 4,
                    pointHoverRadius: 6
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false,
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.9)',
                    titleColor: '#fff',
                    bodyColor: '#cbd5e1',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderWidth: 1,
                    padding: 10,
                    boxPadding: 4,
                    usePointStyle: true,
                    callbacks: {
                        label: function(context) {
                            let label = context.dataset.label || '';
                            if (label) {
                                label += ': ';
                            }
                            if (context.parsed.y !== null) {
                                label += context.parsed.y;
                            }
                            return label;
                        }
                    }
                },
                datalabels: { display: false }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(255, 255, 255, 0.05)', drawBorder: false },
                    ticks: { color: '#94a3b8', font: { size: 10 } }
                },
                y: {
                    beginAtZero: true,
                    grid: { color: 'rgba(255, 255, 255, 0.05)', drawBorder: false },
                    ticks: {
                        color: '#64748b',
                        font: { size: 10 },
                        maxTicksLimit: 5,
                        callback: function(value) {
                            if (Math.floor(value) === value) {
                                return value;
                            }
                        }
                    }
                }
            }
        }
    });
}

function renderLpKPIs(kpis) {
    if (!kpis) return;

    const avgScoreEl = document.getElementById('lp-kpi-avg-score');
    const totalAuditsEl = document.getElementById('lp-kpi-total-audits');
    const perfStoresEl = document.getElementById('lp-kpi-perfect-stores');
    const avgScoreCircle = document.getElementById('lp-avg-score-circle'); // Pode precisar do chart

    if (avgScoreEl) avgScoreEl.textContent = formatNumber(kpis.avg_score, 1);
    if (totalAuditsEl) totalAuditsEl.textContent = formatNumber(kpis.total_audits, 0);

    if (perfStoresEl) {
        let pct = kpis.total_audits > 0 ? (kpis.perfect_stores / kpis.total_audits) * 100 : 0;
        perfStoresEl.textContent = formatPercentage(pct, 1);
        updateEl('lp-kpi-perfect-stores-sub', formatNumber(kpis.perfect_stores, 0) + ' Auditorias');
    }
}

window.prevLpPage = function() {
    if (lpCurrentPage > 1) {
        lpCurrentPage--;
        renderLpTable();
    }
};

window.nextLpPage = function() {
    const totalPages = Math.ceil(lpTableData.length / lpRowsPerPage);
    if (lpCurrentPage < totalPages) {
        lpCurrentPage++;
        renderLpTable();
    }
};

window.toggleLpColorFilter = function(color) {
    // If clicking the currently selected color, turn it off
    if (lpCurrentColorFilter === color) {
        lpCurrentColorFilter = null;
    } else {
        lpCurrentColorFilter = color;
    }

    // Update UI
    const colors = ['green', 'yellow', 'red'];
    colors.forEach(c => {
        const btn = document.getElementById(`lp-filter-${c}`);
        if (!btn) return;

        if (lpCurrentColorFilter === null) {
            // No filter active, all normal
            btn.classList.remove('opacity-30', 'border-white');
            btn.classList.add('border-transparent');
        } else if (lpCurrentColorFilter === c) {
            // This is the active filter
            btn.classList.remove('opacity-30', 'border-transparent');
            btn.classList.add('border-white');
        } else {
            // Other filters dim
            btn.classList.add('opacity-30', 'border-transparent');
            btn.classList.remove('border-white');
        }
    });

    // Re-render table with filtering
    lpCurrentPage = 1;
    renderLpTable();
};

function renderLpTable(clients) {
    if (clients) {
        lpOriginalTableData = clients;
        lpCurrentPage = 1;
    }

    // Apply color filter if active
    if (lpCurrentColorFilter) {
        lpTableData = lpOriginalTableData.filter(c => {
            if (lpCurrentColorFilter === 'green') return c.score >= 80;
            if (lpCurrentColorFilter === 'yellow') return c.score >= 50 && c.score < 80;
            if (lpCurrentColorFilter === 'red') return c.score < 50;
            return true;
        });
    } else {
        lpTableData = [...lpOriginalTableData];
    }

    // Removed reset to page 1 to allow pagination to work

    const tbody = document.getElementById('lp-table-body');
    if (!tbody) return;

    const totalRows = lpTableData.length;
    const totalPages = Math.ceil(totalRows / lpRowsPerPage) || 1;

    // Safety check for current page
    if (lpCurrentPage > totalPages) lpCurrentPage = totalPages;
    if (lpCurrentPage < 1) lpCurrentPage = 1;

    const startIndex = (lpCurrentPage - 1) * lpRowsPerPage;
    const endIndex = Math.min(startIndex + lpRowsPerPage, totalRows);

    const paginatedData = lpTableData.slice(startIndex, endIndex);

    tbody.innerHTML = paginatedData.map(c => {
        const colorClass = c.score >= 80 ? 'text-green-400' : c.score >= 50 ? 'text-yellow-400' : 'text-red-400';
        return `
            <tr class="hover:bg-white/10/30 transition-colors">
                <td class="px-6 py-4 text-slate-400 text-xs">${escapeHtml(c.codcli)}</td>
                <td class="px-6 py-4 font-bold text-slate-200">${escapeHtml(c.client_name)}</td>
                <td class="px-6 py-4">
                    <span class="font-bold text-white block">${escapeHtml(c.researcher)}</span>
                </td>
                <td class="px-6 py-4 text-slate-400">${escapeHtml(c.city || '--')}</td>
                <td class="px-6 py-4 text-center font-bold ${colorClass} text-base">${escapeHtml(formatNumber(c.score, 1))}</td>
            </tr>
        `;
    }).join('');

    // Update Pagination UI
    const pageInfoEl = document.getElementById('lp-page-info');
    const prevBtn = document.getElementById('lp-prev-page');
    const nextBtn = document.getElementById('lp-next-page');

    if (pageInfoEl) {
        if (totalRows === 0) {
            pageInfoEl.textContent = '0 de 0';
        } else {
            pageInfoEl.textContent = `${startIndex + 1}-${endIndex} de ${totalRows} (Pág. ${lpCurrentPage}/${totalPages})`;
        }
    }

    if (prevBtn) {
        prevBtn.disabled = lpCurrentPage === 1 || totalRows === 0;
        if (prevBtn.disabled) {
            prevBtn.setAttribute('title', 'Primeira página');
        } else {
            prevBtn.removeAttribute('title');
        }
    }

    if (nextBtn) {
        nextBtn.disabled = lpCurrentPage === totalPages || totalRows === 0;
        if (nextBtn.disabled) {
            nextBtn.setAttribute('title', 'Última página');
        } else {
            nextBtn.removeAttribute('title');
        }
    }
}


async function renderInnovationsMonthView() {
    if (!isInnovationsInitialized) {
        await setupInnovationsFilters();
    }
    updateInnovationsMonthView();
}

async function renderLojaPerfeitaView() {
    window.showDashboardLoading('loja-perfeita-view');
    if (!isLojaPerfeitaInitialized) {
        await setupInnovationsFilters();
        window.showDashboardLoading('loja-perfeita-view'); // Re-assert loader because setupInnovationsFilters might hide it
        await loadLojaPerfeitaFilters();
        setupLpClientSearchAutocomplete();
        isLojaPerfeitaInitialized = true;
    }
    updateLojaPerfeitaView();
}

window.clearAllFilters = async function(prefix) {
    if (prefix === 'innovations') {
        const anoSelect = document.getElementById('innovations-ano-filter');
        const mesSelect = document.getElementById('innovations-mes-filter');

        await fetchLastSalesDate();
        let refLastSalesDate = null;
        try {
            if (typeof lastSalesDate !== 'undefined') refLastSalesDate = lastSalesDate;
            else if (window.lastSalesDate) refLastSalesDate = window.lastSalesDate;
        } catch(e) {}
        
        if (!refLastSalesDate) {
            if (typeof fetchLastSalesDate === 'function') {
                refLastSalesDate = await fetchLastSalesDate();
            } else if (typeof window.fetchLastSalesDate === 'function') {
                refLastSalesDate = await window.fetchLastSalesDate();
            }
        }
        const { currentYear, currentMonth } = typeof getDefaultFilterDates === 'function' ? getDefaultFilterDates(refLastSalesDate) : {currentYear: new Date().getFullYear(), currentMonth: new Date().getMonth() + 1};

        if (anoSelect) {
            // Check if currentYear is in options, if not default to 'todos'
            let hasYear = Array.from(anoSelect.options).some(opt => opt.value === currentYear);
            anoSelect.value = hasYear ? currentYear : 'todos';
            anoSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (mesSelect) {
            mesSelect.value = currentMonth;
            mesSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
        
        clearArrays(innovationsSelectedSupervisors, innovationsSelectedVendedores, innovationsSelectedCidades, innovationsSelectedTiposVenda, innovationsSelectedRedes, innovationsSelectedFiliais, innovationsSelectedCategorias);
        
        // Uncheck all custom select items visually
        const wrappers = [
            'innovations-supervisor-filter-dropdown', 'innovations-vendedor-filter-dropdown',
            'innovations-cidade-filter-dropdown', 'innovations-tipovenda-filter-dropdown',
            'innovations-rede-filter-dropdown', 'innovations-filial-filter-dropdown',
            'innovations-categoria-filter-dropdown'
        ];


        wrappers.forEach(id => {
            const dropdown = document.getElementById(id);
            if (dropdown) {
                uncheckAllCheckboxes(dropdown);
            }
        });

        // Clear visual tags if any (they are usually sibling or child elements of the dropdown container)
        const tagContainers = [
            'innovations-supervisor-filter-dropdown', 'innovations-vendedor-filter-dropdown',
            'innovations-cidade-filter-dropdown', 'innovations-tipovenda-filter-dropdown',
            'innovations-rede-filter-dropdown', 'innovations-filial-filter-dropdown',
            'innovations-categoria-filter-dropdown'
        ];
        tagContainers.forEach(id => {
            const dropdown = document.getElementById(id);
            if (dropdown && dropdown.parentElement) {
                const tagContainer = dropdown.parentElement.querySelector('.flex.flex-wrap.gap-1.items-center');
                if (tagContainer) tagContainer.innerHTML = '';
            }
        });


        // Reset Search Inputs
        const searchInputIds = [
            'innovations-supervisor-filter-search', 'innovations-vendedor-filter-search',
            'innovations-cidade-filter-search', 'innovations-rede-filter-search'
        ];
        searchInputIds.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        // Reset button labels
        const btns = [
            'innovations-supervisor-filter-btn', 'innovations-vendedor-filter-btn',
            'innovations-cidade-filter-btn', 'innovations-tipovenda-filter-btn',
            'innovations-rede-filter-btn', 'innovations-filial-filter-btn',
            'innovations-categoria-filter-btn'
        ];
        btns.forEach(id => {
            const btn = document.getElementById(id);
            if (btn) {
                const span = btn.querySelector('span');
                if (span) {
                    if (id.includes('vendedor') || id.includes('fornecedor') || id.includes('supervisor') || id.includes('tipovenda')) {
                        span.textContent = 'Todos';
                    } else {
                        span.textContent = 'Todas';
                    }
                }
            }
        });

        // We must re-setup the filters to ensure options are refreshed correctly.
        // `isInnovationsInitialized` flag is true, so `setupInnovationsFilters` won't run its code.
        // We will directly call the RPC to get fresh filters without any active selection.
        const filters = {
            p_ano: null,
            p_mes: null,
            p_cidade: [], p_filial: [], p_supervisor: [], p_vendedor: [],
            p_rede: [], p_tipovenda: [], p_categoria: []
        };
        supabase.rpc('get_dashboard_filters', filters).then(({data, error}) => {
            if (data && !error) {
                // Re-bind the standard multi-selects to ensure the checkboxes are correctly refreshed from DB
                window.setupDefaultMultiSelect(document.getElementById('innovations-supervisor-filter-btn'), document.getElementById('innovations-supervisor-filter-dropdown'), document.getElementById('innovations-supervisor-filter-dropdown'), data.supervisors, innovationsSelectedSupervisors);
                window.setupDefaultMultiSelect(document.getElementById('innovations-vendedor-filter-btn'), document.getElementById('innovations-vendedor-filter-dropdown'), document.getElementById('innovations-vendedor-filter-list'), data.vendedores, innovationsSelectedVendedores, document.getElementById('innovations-vendedor-filter-search'));
                window.setupDefaultMultiSelect(document.getElementById('innovations-cidade-filter-btn'), document.getElementById('innovations-cidade-filter-dropdown'), document.getElementById('innovations-cidade-filter-list'), data.cidades, innovationsSelectedCidades, document.getElementById('innovations-cidade-filter-search'));
                window.setupDefaultMultiSelect(document.getElementById('innovations-tipovenda-filter-btn'), document.getElementById('innovations-tipovenda-filter-dropdown'), document.getElementById('innovations-tipovenda-filter-dropdown'), data.tipos_venda, innovationsSelectedTiposVenda);
                
                const redes = ['C/ REDE', 'S/ REDE', ...(data.redes || [])];
                window.setupDefaultMultiSelect(document.getElementById('innovations-rede-filter-btn'), document.getElementById('innovations-rede-filter-dropdown'), document.getElementById('innovations-rede-filter-list'), redes, innovationsSelectedRedes, document.getElementById('innovations-rede-filter-search'));
                
                window.setupDefaultMultiSelect(document.getElementById('innovations-filial-filter-btn'), document.getElementById('innovations-filial-filter-dropdown'), document.getElementById('innovations-filial-filter-dropdown'), data.filiais, innovationsSelectedFiliais);
                
                supabase.from('data_innovations').select('inovacoes').order('inovacoes', { ascending: true }).then(({data: inovacData}) => {
                    if (inovacData) {
                        const uniqueInovacoes = [...new Set(inovacData.map(i => i.inovacoes).filter(i => i))];
                        window.setupDefaultMultiSelect(document.getElementById('innovations-categoria-filter-btn'), document.getElementById('innovations-categoria-filter-dropdown'), document.getElementById('innovations-categoria-filter-dropdown'), uniqueInovacoes, innovationsSelectedCategorias);
                    }
                    updateInnovationsMonthView();
                });
            } else {
                updateInnovationsMonthView();
            }
        });

    } else if (prefix === 'estrelas') {
        const anoSelect = document.getElementById('estrelas-ano-filter');
        const mesSelect = document.getElementById('estrelas-mes-filter');

        if(typeof fetchLastSalesDate === 'function') await fetchLastSalesDate();
        let refLastSalesDate = null;
        try {
            if (typeof lastSalesDate !== 'undefined') refLastSalesDate = lastSalesDate;
            else if (window.lastSalesDate) refLastSalesDate = window.lastSalesDate;
        } catch(e) {}
        
        if (!refLastSalesDate) {
            if (typeof fetchLastSalesDate === 'function') {
                refLastSalesDate = await fetchLastSalesDate();
            } else if (typeof window.fetchLastSalesDate === 'function') {
                refLastSalesDate = await window.fetchLastSalesDate();
            }
        }
        const { currentYear, currentMonth } = typeof getDefaultFilterDates === 'function' ? getDefaultFilterDates(refLastSalesDate) : {currentYear: new Date().getFullYear(), currentMonth: new Date().getMonth() + 1};

        if (anoSelect) {
            let hasYear = Array.from(anoSelect.options).some(opt => opt.value === currentYear);
            anoSelect.value = hasYear ? currentYear : 'todos';
            anoSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (mesSelect) {
            mesSelect.value = currentMonth;
            mesSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }

        clearArrays(estrelasSelectedSupervisors, estrelasSelectedVendedores, estrelasSelectedCidades, estrelasSelectedTiposVenda, estrelasSelectedRedes, estrelasSelectedFiliais, estrelasSelectedCategorias, estrelasSelectedFornecedores);

        const wrappers = [
            'estrelas-supervisor-filter-dropdown', 'estrelas-vendedor-filter-dropdown',
            'estrelas-cidade-filter-dropdown', 'estrelas-tipovenda-filter-dropdown',
            'estrelas-rede-filter-dropdown', 'estrelas-filial-filter-dropdown',
            'estrelas-categoria-filter-dropdown', 'estrelas-fornecedor-filter-dropdown'
        ];

        wrappers.forEach(id => {
            const dropdown = document.getElementById(id);
            if (dropdown) {
                uncheckAllCheckboxes(dropdown);
            }
        });

        const searchInputIds = [
            'estrelas-supervisor-filter-search', 'estrelas-vendedor-filter-search',
            'estrelas-cidade-filter-search', 'estrelas-rede-filter-search',
            'estrelas-categoria-filter-search', 'estrelas-fornecedor-filter-search'
        ];
        searchInputIds.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        const btns = [
            'estrelas-supervisor-filter-btn', 'estrelas-vendedor-filter-btn',
            'estrelas-cidade-filter-btn', 'estrelas-tipovenda-filter-btn',
            'estrelas-rede-filter-btn', 'estrelas-filial-filter-btn',
            'estrelas-categoria-filter-btn', 'estrelas-fornecedor-filter-btn'
        ];
        btns.forEach(id => {
            const btn = document.getElementById(id);
            if (btn) {
                const span = btn.querySelector('span');
                if (span) {
                    if (id.includes('vendedor') || id.includes('fornecedor') || id.includes('supervisor') || id.includes('tipovenda')) {
                        span.textContent = 'Todos';
                    } else {
                        span.textContent = 'Todas';
                    }
                }
            }
        });

        const filters = {
            p_ano: null, p_mes: null, p_cidade: [], p_filial: [], p_supervisor: [],
            p_vendedor: [], p_rede: [], p_tipovenda: [], p_categoria: [], p_fornecedor: []
        };
        supabase.rpc('get_dashboard_filters', filters).then(({data, error}) => {
            if (data && !error && typeof window.setupDefaultMultiSelect === 'function') {
                window.setupDefaultMultiSelect(document.getElementById('estrelas-supervisor-filter-btn'), document.getElementById('estrelas-supervisor-filter-dropdown'), document.getElementById('estrelas-supervisor-filter-dropdown'), data.supervisors, estrelasSelectedSupervisors);
                window.setupDefaultMultiSelect(document.getElementById('estrelas-vendedor-filter-btn'), document.getElementById('estrelas-vendedor-filter-dropdown'), document.getElementById('estrelas-vendedor-filter-list'), data.vendedores, estrelasSelectedVendedores, document.getElementById('estrelas-vendedor-filter-search'));
                window.setupDefaultMultiSelect(document.getElementById('estrelas-fornecedor-filter-btn'), document.getElementById('estrelas-fornecedor-filter-dropdown'), document.getElementById('estrelas-fornecedor-filter-list'), data.fornecedores, estrelasSelectedFornecedores, document.getElementById('estrelas-fornecedor-filter-search'), true);
                window.setupDefaultMultiSelect(document.getElementById('estrelas-cidade-filter-btn'), document.getElementById('estrelas-cidade-filter-dropdown'), document.getElementById('estrelas-cidade-filter-list'), data.cidades, estrelasSelectedCidades, document.getElementById('estrelas-cidade-filter-search'));
                window.setupDefaultMultiSelect(document.getElementById('estrelas-tipovenda-filter-btn'), document.getElementById('estrelas-tipovenda-filter-dropdown'), document.getElementById('estrelas-tipovenda-filter-dropdown'), data.tipos_venda, estrelasSelectedTiposVenda);

                const redes = ['C/ REDE', 'S/ REDE', ...(data.redes || [])];
                window.setupDefaultMultiSelect(document.getElementById('estrelas-rede-filter-btn'), document.getElementById('estrelas-rede-filter-dropdown'), document.getElementById('estrelas-rede-filter-list'), redes, estrelasSelectedRedes, document.getElementById('estrelas-rede-filter-search'));

                window.setupDefaultMultiSelect(document.getElementById('estrelas-filial-filter-btn'), document.getElementById('estrelas-filial-filter-dropdown'), document.getElementById('estrelas-filial-filter-dropdown'), data.filiais, estrelasSelectedFiliais);
                window.setupDefaultMultiSelect(document.getElementById('estrelas-categoria-filter-btn'), document.getElementById('estrelas-categoria-filter-dropdown'), document.getElementById('estrelas-categoria-filter-list'), data.categorias || [], estrelasSelectedCategorias, document.getElementById('estrelas-categoria-filter-search'));

                updateEstrelasView();
            } else {
                updateEstrelasView();
            }
        });

    } else if (prefix === 'agenda') {
        clearArrays(agendaSelectedSupervisors, agendaSelectedRotas, agendaSelectedFoco);

        ['agenda-supervisor', 'agenda-rota', 'agenda-foco'].forEach(pref => {
            const btn = document.getElementById(`${pref}-filter-btn`);
            if (btn) {
                const label = pref.includes('supervisor') ? 'Todos' : 'Todas';
                const span = btn.querySelector('span.truncate');
                if (span) {
                    span.textContent = label;
                } else {
                    btn.innerHTML = `<span class="truncate pr-2">${label}</span><svg aria-hidden="true" class="w-4 h-4 text-slate-400 flex-shrink-0 transition-transform duration-200" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path></svg>`;
                }
            }
            const dropdown = document.getElementById(`${pref}-filter-dropdown`);
            if (dropdown) {
                uncheckAllCheckboxes(dropdown);
            }
        });

        const anoSelect = document.getElementById('agenda-ano-filter');
        const mesSelect = document.getElementById('agenda-mes-filter');

        const currentYear = new Date().getFullYear().toString();
        const currentMonth = (new Date().getMonth() + 1).toString().padStart(2, '0');

        if (anoSelect) {
            let hasYear = Array.from(anoSelect.options).some(opt => opt.value === currentYear);
            anoSelect.value = hasYear ? currentYear : 'todos';
            anoSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (mesSelect) {
            mesSelect.value = currentMonth;
            mesSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
        
        // No need to call updateAgendaView directly, as the dispatchEvent('change') on ano/mes selects will trigger handleAgendaFilterChange if they are attached, OR the user might not have them.
        // Actually, let's call it just to be safe, but wait, if dispatchEvent triggers debounce, and we call it, it might trigger twice.
        // Let's just call it directly to ensure update, as debounce will protect us.
        handleAgendaFilterChange();
    } else if (prefix === 'lp') {
        const anoSelect = document.getElementById('lp-ano-filter');
        const mesSelect = document.getElementById('lp-mes-filter');
        
        if(typeof fetchLastSalesDate === 'function') await fetchLastSalesDate();
        let refLastSalesDate = null;
        try {
            if (typeof lastSalesDate !== 'undefined') refLastSalesDate = lastSalesDate;
            else if (window.lastSalesDate) refLastSalesDate = window.lastSalesDate;
        } catch(e) {}
        
        if (!refLastSalesDate) {
            if (typeof fetchLastSalesDate === 'function') {
                refLastSalesDate = await fetchLastSalesDate();
            } else if (typeof window.fetchLastSalesDate === 'function') {
                refLastSalesDate = await window.fetchLastSalesDate();
            }
        }
        const { currentYear, currentMonth } = typeof getDefaultFilterDates === 'function' ? getDefaultFilterDates(refLastSalesDate) : {currentYear: new Date().getFullYear(), currentMonth: new Date().getMonth() + 1};
        
        if (anoSelect) {
            let hasYear = Array.from(anoSelect.options).some(opt => opt.value === currentYear);
            anoSelect.value = hasYear ? currentYear : 'todos';
            // Update visual state of custom dropdown without triggering 'change' event to avoid race condition with explicit loadLojaPerfeitaFilters(true)
            const span = anoSelect.nextElementSibling?.querySelector('span');
            if (span && anoSelect.options[anoSelect.selectedIndex]) {
                span.textContent = anoSelect.options[anoSelect.selectedIndex].text;
            }
        }
        if (mesSelect) {
            mesSelect.value = currentMonth;
            const span = mesSelect.nextElementSibling?.querySelector('span');
            if (span && mesSelect.options[mesSelect.selectedIndex]) {
                span.textContent = mesSelect.options[mesSelect.selectedIndex].text;
            }
        }

        clearArrays(lpSelectedCidades, lpSelectedFiliais, lpSelectedSupervisors, lpSelectedVendedores, lpSelectedRedes, lpSelectedPesquisadores);
        
        ['lp-filial', 'lp-supervisor', 'lp-vendedor', 'lp-rede', 'lp-cidade', 'lp-pesquisador'].forEach(prefix => {
            const btn = document.getElementById(`${prefix}-filter-btn`);
            if (btn) {
                btn.innerHTML = `<span class="truncate">Todos</span><svg class="w-3 h-3 text-slate-400 ml-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"></path></svg>`;
                btn.classList.remove("text-white", "font-medium", "bg-white/10");
                btn.classList.add("text-slate-300");
            }
            const dropdown = document.getElementById(`${prefix}-filter-dropdown`);
            if (dropdown) {
                uncheckAllCheckboxes(dropdown);
            }

            // clear search inputs if they exist
            const searchInput = document.getElementById(`${prefix}-filter-search`);
            if (searchInput) searchInput.value = '';
        });
        
        // Clear Client Autocomplete
        lpSelectedClient = null;
        const lpClientInput = document.getElementById('lp-cliente-search-input');
        const lpClientClearBtn = document.getElementById('lp-cliente-search-clear');
        const lpClientDropdown = document.getElementById('lp-cliente-search-dropdown');
        if (lpClientInput) lpClientInput.value = '';
        if (lpClientClearBtn) lpClientClearBtn.classList.add('hidden');
        if (lpClientDropdown) lpClientDropdown.classList.add('hidden');
        loadLojaPerfeitaFilters(true);
        
        updateLojaPerfeitaView();
    }
};

// --- ESTRELAS VIEW LOGIC ---

// DOM Elements
const estrelasSupervisorFilterBtn = document.getElementById('estrelas-supervisor-filter-btn');
const estrelasSupervisorFilterDropdown = document.getElementById('estrelas-supervisor-filter-dropdown');
const estrelasVendedorFilterBtn = document.getElementById('estrelas-vendedor-filter-btn');
const estrelasVendedorFilterDropdown = document.getElementById('estrelas-vendedor-filter-dropdown');
const estrelasVendedorFilterList = document.getElementById('estrelas-vendedor-filter-list');
const estrelasVendedorFilterSearch = document.getElementById('estrelas-vendedor-filter-search');
const estrelasFornecedorFilterBtn = document.getElementById('estrelas-fornecedor-filter-btn');
const estrelasFornecedorFilterDropdown = document.getElementById('estrelas-fornecedor-filter-dropdown');
const estrelasFornecedorFilterList = document.getElementById('estrelas-fornecedor-filter-list');
const estrelasFornecedorFilterSearch = document.getElementById('estrelas-fornecedor-filter-search');
const estrelasCidadeFilterBtn = document.getElementById('estrelas-cidade-filter-btn');
const estrelasCidadeFilterDropdown = document.getElementById('estrelas-cidade-filter-dropdown');
const estrelasCidadeFilterList = document.getElementById('estrelas-cidade-filter-list');
const estrelasCidadeFilterSearch = document.getElementById('estrelas-cidade-filter-search');
const estrelasTipovendaFilterBtn = document.getElementById('estrelas-tipovenda-filter-btn');
const estrelasTipovendaFilterDropdown = document.getElementById('estrelas-tipovenda-filter-dropdown');
const estrelasRedeFilterBtn = document.getElementById('estrelas-rede-filter-btn');
const estrelasRedeFilterDropdown = document.getElementById('estrelas-rede-filter-dropdown');
const estrelasRedeFilterList = document.getElementById('estrelas-rede-filter-list');
const estrelasRedeFilterSearch = document.getElementById('estrelas-rede-filter-search');
const estrelasFilialFilterBtn = document.getElementById('estrelas-filial-filter-btn');
const estrelasFilialFilterDropdown = document.getElementById('estrelas-filial-filter-dropdown');
const estrelasCategoriaFilterBtn = document.getElementById('estrelas-categoria-filter-btn');
const estrelasCategoriaFilterDropdown = document.getElementById('estrelas-categoria-filter-dropdown');
const estrelasCategoriaFilterList = document.getElementById('estrelas-categoria-filter-list');
const estrelasCategoriaFilterSearch = document.getElementById('estrelas-categoria-filter-search');


const handleEstrelasFilterChange = () => {
    updateEstrelasView();
};

document.addEventListener('click', (e) => {
    const dropdowns = [
        estrelasSupervisorFilterDropdown, estrelasVendedorFilterDropdown,
        estrelasCidadeFilterDropdown, estrelasTipovendaFilterDropdown,
        estrelasRedeFilterDropdown, estrelasFilialFilterDropdown,
        estrelasCategoriaFilterDropdown, estrelasFornecedorFilterDropdown
    ];
    const btns = [
        estrelasSupervisorFilterBtn, estrelasVendedorFilterBtn,
        estrelasCidadeFilterBtn, estrelasTipovendaFilterBtn,
        estrelasRedeFilterBtn, estrelasFilialFilterBtn,
        estrelasCategoriaFilterBtn, estrelasFornecedorFilterBtn
    ];
    let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);

    const view = document.getElementById('estrelas-view');
    if (anyClosed && view && !view.classList.contains('hidden')) {
        handleEstrelasFilterChange();
    }
});


const setupEstrelasFilters = async () => {
    if (isEstrelasInitialized) return;


    const filters = {
        p_ano: null,
        p_mes: null,
        p_filial: [],
        p_cidade: [],
        p_supervisor: [],
        p_vendedor: [],
        p_fornecedor: [],
        p_tipovenda: [],
        p_rede: [],
        p_categoria: []
    };

    let filterData = null;
    try {
        const { data } = await supabase.rpc('get_dashboard_filters', filters);
        filterData = data;
    } catch (e) {
        AppLog.error(e);
    }

    if (!filterData) {
        window.hideDashboardLoading('estrelas-view');
        return;
    }

    // Load Ano and Mes
    const anoSelect = document.getElementById('estrelas-ano-filter');
    const mesSelect = document.getElementById('estrelas-mes-filter');

    // We assume fetchLastSalesDate logic is available globally (it is in app.js)
    if(typeof fetchLastSalesDate === 'function') await fetchLastSalesDate();
    let refLastSalesDate = null;
        try {
            if (typeof lastSalesDate !== 'undefined') refLastSalesDate = lastSalesDate;
            else if (window.lastSalesDate) refLastSalesDate = window.lastSalesDate;
        } catch(e) {}
        
        if (!refLastSalesDate) {
            if (typeof fetchLastSalesDate === 'function') {
                refLastSalesDate = await fetchLastSalesDate();
            } else if (typeof window.fetchLastSalesDate === 'function') {
                refLastSalesDate = await window.fetchLastSalesDate();
            }
        }
        const { currentYear, currentMonth } = typeof getDefaultFilterDates === 'function' ? getDefaultFilterDates(refLastSalesDate) : {currentYear: new Date().getFullYear(), currentMonth: new Date().getMonth() + 1};

    if (anoSelect && filterData.anos) {
        // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
        anoSelect.innerHTML = generateYearOptionsHtml(filterData.anos);

        let hasYear = Array.from(anoSelect.options).some(opt => opt.value === currentYear);
        anoSelect.value = hasYear ? currentYear : 'todos';

        if(typeof window.enhanceSelectToCustomDropdown === 'function') window.enhanceSelectToCustomDropdown(anoSelect);
        anoSelect.addEventListener('change', handleEstrelasFilterChange);
    }

    if (mesSelect) {
        // ⚡ Bolt Optimization: Use single innerHTML assignment instead of verbose document.createElement in loop
        mesSelect.innerHTML = generateMonthOptionsHtml('Todos', '', true);

        mesSelect.value = currentMonth;
        mesSelect.dispatchEvent(new Event('change', { bubbles: true }));

        if(typeof window.enhanceSelectToCustomDropdown === 'function') window.enhanceSelectToCustomDropdown(mesSelect);
        mesSelect.addEventListener('change', handleEstrelasFilterChange);
    }

    if(typeof window.setupDefaultMultiSelect === 'function') {
        window.setupDefaultMultiSelect(estrelasSupervisorFilterBtn, estrelasSupervisorFilterDropdown, estrelasSupervisorFilterDropdown, filterData.supervisors, estrelasSelectedSupervisors);
        window.setupDefaultMultiSelect(estrelasVendedorFilterBtn, estrelasVendedorFilterDropdown, estrelasVendedorFilterList, filterData.vendedores, estrelasSelectedVendedores, estrelasVendedorFilterSearch);
        window.setupDefaultMultiSelect(estrelasFornecedorFilterBtn, estrelasFornecedorFilterDropdown, estrelasFornecedorFilterList, filterData.fornecedores, estrelasSelectedFornecedores, estrelasFornecedorFilterSearch, true);
        window.setupDefaultMultiSelect(estrelasCidadeFilterBtn, estrelasCidadeFilterDropdown, estrelasCidadeFilterList, filterData.cidades, estrelasSelectedCidades, estrelasCidadeFilterSearch);
        window.setupDefaultMultiSelect(estrelasTipovendaFilterBtn, estrelasTipovendaFilterDropdown, estrelasTipovendaFilterDropdown, filterData.tipos_venda, estrelasSelectedTiposVenda);

        const redes = ['C/ REDE', 'S/ REDE', ...(filterData.redes || [])];
        window.setupDefaultMultiSelect(estrelasRedeFilterBtn, estrelasRedeFilterDropdown, estrelasRedeFilterList, redes, estrelasSelectedRedes, estrelasRedeFilterSearch);

        window.setupDefaultMultiSelect(estrelasFilialFilterBtn, estrelasFilialFilterDropdown, estrelasFilialFilterDropdown, filterData.filiais, estrelasSelectedFiliais);
        window.setupDefaultMultiSelect(estrelasCategoriaFilterBtn, estrelasCategoriaFilterDropdown, estrelasCategoriaFilterList, filterData.categorias || [], estrelasSelectedCategorias, estrelasCategoriaFilterSearch);
    }

    isEstrelasInitialized = true;
};

async function renderEstrelasView() {
    window.showDashboardLoading('estrelas-view');
    if (!isEstrelasInitialized) {
        await setupEstrelasFilters();
        window.showDashboardLoading('estrelas-view'); // Re-assert loader because setupEstrelasFilters hides it
    }
    updateEstrelasView();
}

function formatEstrelasGap(meta, realizado, unit = 'PDVs', title = 'Gap') {
    if (!(meta > 0)) return { label: title + ': sem meta', color: 'text-slate-400' };
    const decimals = unit === 't' ? 2 : 0;
    const factor = 10 ** decimals;
    const saldo = Math.round(((Number(realizado) || 0) - meta) * factor) / factor;
    const quantidade = Math.abs(saldo).toLocaleString('pt-BR', {
        minimumFractionDigits: decimals, maximumFractionDigits: decimals
    });
    return saldo < 0
        ? { label: `${title}: faltam ${quantidade} ${unit}`, color: 'text-amber-300' }
        : { label: saldo > 0 ? `${title}: ${quantidade} ${unit} acima da meta` : title + ': meta atingida', color: 'text-emerald-400' };
}

let estrelasMalhaAtiva = false;
let estrelasMalhaExibida = false;
let estrelasRequest = 0;
document.getElementById('estrelas-malha-toggle')?.addEventListener('click', () => {
    estrelasMalhaAtiva = !estrelasMalhaAtiva;
    updateEstrelasView();
});

async function updateEstrelasView() {
    const request = ++estrelasRequest;
    const malha = estrelasMalhaAtiva;
    const toggle = document.getElementById('estrelas-malha-toggle');
    const scope = document.getElementById('estrelas-malha-scope');
    AppLog.log("Estrelas view updating...");
    
    // Show overlay handled by showDashboardLoading
    window.showDashboardLoading('estrelas-view');

    try {
        const filters = {
            p_ano: document.getElementById('estrelas-ano-filter')?.value === 'todos' ? null : document.getElementById('estrelas-ano-filter')?.value,
            p_mes: document.getElementById('estrelas-mes-filter')?.value === '' ? null : document.getElementById('estrelas-mes-filter')?.value,
            p_filial: (estrelasSelectedFiliais && estrelasSelectedFiliais.length) ? estrelasSelectedFiliais : null,
            p_cidade: (estrelasSelectedCidades && estrelasSelectedCidades.length) ? estrelasSelectedCidades : null,
            p_supervisor: (estrelasSelectedSupervisors && estrelasSelectedSupervisors.length) ? estrelasSelectedSupervisors : null,
            p_vendedor: (estrelasSelectedVendedores && estrelasSelectedVendedores.length) ? estrelasSelectedVendedores : null,
            p_fornecedor: (estrelasSelectedFornecedores && estrelasSelectedFornecedores.length) ? estrelasSelectedFornecedores : null,
            p_tipovenda: (estrelasSelectedTiposVenda && estrelasSelectedTiposVenda.length) ? estrelasSelectedTiposVenda : null,
            p_rede: (estrelasSelectedRedes && estrelasSelectedRedes.length) ? estrelasSelectedRedes : null,
            p_categoria: (estrelasSelectedCategorias && estrelasSelectedCategorias.length) ? estrelasSelectedCategorias : null
        };

        const { data, error } = await supabase.rpc(malha ? 'get_estrelas_malha_kpis_data' : 'get_estrelas_kpis_data', filters);

        if (request !== estrelasRequest) return;

        if (error) throw error;

        estrelasMalhaExibida = malha;
        toggle?.setAttribute('aria-pressed', String(malha));
        if (scope) scope.hidden = !malha;

        // --- Dynamic Metas ---
        const metaSelloutSalty = data.sellout_salty_meta || 0;
        const metaSelloutFoods = data.sellout_foods_meta || 0;
        const metaSellout = metaSelloutSalty + metaSelloutFoods;
        
        const metaPos = data.positivacao_meta || 0;
        const metaAcel = data.aceleradores_meta || 0;

        // Helper function to safely update DOM

        // Update UI
        updateEl('sellout-meta-val', `${metaSellout.toFixed(2)} tons`);
        updateEl('sellout-meta-salty-val', `${metaSelloutSalty.toFixed(2)} tons`);
        updateEl('sellout-meta-foods-val', `${metaSelloutFoods.toFixed(2)} tons`);
        updateEl('sellout-realizado-val', `${data.sellout_salty + data.sellout_foods < 0.01 ? '0.00' : (data.sellout_salty + data.sellout_foods).toFixed(2)} tons`);
        updateEl('sellout-salty-val', `${data.sellout_salty < 0.01 ? '0.00' : data.sellout_salty.toFixed(2)} tons`);
        updateEl('sellout-foods-val', `${data.sellout_foods < 0.01 ? '0.00' : data.sellout_foods.toFixed(2)} tons`);
        
        // Remove old unused nodes safely if they exist in DOM (just in case they weren't removed from HTML)
        updateEl('pontos-possiveis-sellout', data.base_clientes);
        updateEl('pontos-parciais-sellout', 0);

        // Store the details globally for the modal
        estrelasDetailedData = data.detalhes || [];
        estrelasQtdMarcas = data.aceleradores_qtd_marcas || 0;

        updateEl('pos-meta-val', `${metaPos} PDV(s)`);
        updateEl('pos-realizado-salty-val', `${data.positivacao_salty} PDV(s)`);
        updateEl('pos-realizado-foods-val', `${data.positivacao_foods} PDV(s)`);
        updateEl('pontos-possiveis-pos', data.base_clientes);

        updateEl('acel-meta-val', metaAcel);
        updateEl('aceleradores-realizado-val', data.aceleradores_realizado);
        updateEl('aceleradores-parcial-val', data.aceleradores_parcial);

        for (const [id, meta, realizado, unit, title] of [
            ['sellout-gap-realizado', metaSellout, data.sellout_salty + data.sellout_foods, 't', 'Gap Geral'],
            ['sellout-gap-salty', metaSelloutSalty, data.sellout_salty, 't', 'Gap Salty'],
            ['sellout-gap-foods', metaSelloutFoods, data.sellout_foods, 't', 'Gap Foods'],
            ['pos-gap-val', metaPos, data.positivacao_salty, 'PDVs', 'Gap Salty'],
            ['acel-gap-val', metaAcel, data.aceleradores_realizado]
        ]) {
            const el = document.getElementById(id);
            if (!el) continue;
            const { label, color } = formatEstrelasGap(meta, realizado, unit, title);
            el.textContent = label;
            el.classList.remove('text-slate-400', 'text-amber-300', 'text-emerald-400');
            el.classList.add(color);
        }

        updateEl('pontos-possiveis-acel', data.base_clientes);

        // Progress Bars
        let pctPos = metaPos > 0 ? (data.positivacao_salty / metaPos) * 100 : (data.positivacao_salty > 0 ? 100 : 0);
        let pctAcel = metaAcel > 0 ? (data.aceleradores_realizado / metaAcel) * 100 : (data.aceleradores_realizado > 0 ? 100 : 0);
        
        let realizedSellout = data.sellout_salty + data.sellout_foods;
        let pctSellout = metaSellout > 0 ? (realizedSellout / metaSellout) * 100 : (realizedSellout > 0 ? 100 : 0);

        updateEl('sellout-pdb-bar', `${formatPercentage(Math.min(pctSellout, 100), 0)}`, true);
        updateEl('sellout-pdb-pct', `${formatPercentage(pctSellout, 0)}`);

        updateEl('pos-salty-bar', `${formatPercentage(Math.min(pctPos, 100), 0)}`, true);
        updateEl('pos-salty-pct', `${formatPercentage(pctPos, 0)}`);

        updateEl('acel-batatas-bar', `${formatPercentage(Math.min(pctAcel, 100), 0)}`, true);
        updateEl('acel-batatas-pct', `${formatPercentage(pctAcel, 0)}`);

    } catch (err) {
        if (request !== estrelasRequest) return;
        estrelasMalhaAtiva = estrelasMalhaExibida;
        window.showToast?.('error', 'Não foi possível atualizar o painel de Estrelas.');
        AppLog.error("Erro ao carregar dados de KPIs Estrelas:", err);
        // Optionally show a toast error
    } finally {
        if (request === estrelasRequest) window.hideDashboardLoading('estrelas-view');
    }
}


// Cache and share reads independently: goal updates must not repeat an in-flight RPC.
function readFrequencyPanel(rpc, cacheKey, filters) {
    if (frequencyReads.has(cacheKey)) return frequencyReads.get(cacheKey);
    const pending = (async () => {
        try {
            const cached = await getFromCache(cacheKey);
            if (cached?.data && cached.timestamp && Date.now() - cached.timestamp < 86400000) {
                return cached.data;
            }
        } catch (error) { AppLog.warn('Frequency/Mix cache error:', error); }
        const {data, error} = await supabase.rpc(rpc, filters);
        if (error) throw error;
        if (!data) throw new Error('Resposta vazia: ' + rpc);
        try { await saveToCache(cacheKey, data); }
        catch (error) { AppLog.warn('Frequency/Mix cache write error:', error); }
        return data;
    })();
    frequencyReads.set(cacheKey, pending);
    const cleanup = () => {
        if (frequencyReads.get(cacheKey) === pending) frequencyReads.delete(cacheKey);
    };
    pending.then(cleanup, cleanup);
    return pending;
}

async function loadFrequencyTable(filters, goals) {
    const requestId = ++frequencyRequest;
    const isCurrent = () => requestId === frequencyRequest;
    const tableBody = document.getElementById('frequency-table-body');
    const tableFooter = document.getElementById('frequency-table-footer');
    if (!tableBody || !tableFooter) return;

    const reqFilters = {
        p_filial: (filters.p_filial && filters.p_filial.length) ? filters.p_filial : null,
        p_cidade: (filters.p_cidade && filters.p_cidade.length) ? filters.p_cidade : null,
        p_supervisor: (filters.p_supervisor && filters.p_supervisor.length) ? filters.p_supervisor : null,
        p_vendedor: (filters.p_vendedor && filters.p_vendedor.length) ? filters.p_vendedor : null,
        p_fornecedor: (filters.p_fornecedor && filters.p_fornecedor.length) ? filters.p_fornecedor : null,
        p_ano: filters.p_ano ? String(filters.p_ano) : null,
        p_mes: filters.p_mes ? String(filters.p_mes) : null,
        p_tipovenda: (filters.p_tipovenda && filters.p_tipovenda.length) ? filters.p_tipovenda : null,
        p_rede: (filters.p_rede && filters.p_rede.length) ? filters.p_rede : null,
        p_produto: (filters.p_produto && filters.p_produto.length) ? filters.p_produto : null,
        p_categoria: (filters.p_categoria && filters.p_categoria.length) ? filters.p_categoria : null
    };

    const freqCacheKey = generateCacheKey('frequency_data', reqFilters);
    const mixCacheKey = generateCacheKey('mix_data', reqFilters);
    if (frequencyPanelKey !== freqCacheKey) {
        frequencyPanelKey = freqCacheKey;
        tableBody.innerHTML = renderTableEmptyState('8', 'Carregando Frequência...', false, 'py-4 text-xs');
        tableFooter.innerHTML = '';
        for (const id of ['frequencyChartContainer', 'mixSaltyFoodsChartContainer']) {
            const container = document.getElementById(id);
            if (container) container.innerHTML = '<p class="text-xs text-slate-400">Carregando...</p>';
        }
    }

    const frequency = readFrequencyPanel('get_frequency_table_data', freqCacheKey, reqFilters)
        .then(data => {
            if (!isCurrent()) return;
            renderFrequencyTable(data, tableBody, tableFooter);
            renderFrequencyChart(data);
        }).catch(error => {
            AppLog.error('Erro ao carregar frequência:', error);
            if (!isCurrent()) return;
            tableBody.innerHTML = renderTableEmptyState('8', 'Erro ao carregar dados.', true, 'py-4 text-xs');
            const container = document.getElementById('frequencyChartContainer');
            if (container) container.innerHTML = '<p class="text-xs text-red-400">Erro ao carregar frequência.</p>';
        });
    const mix = readFrequencyPanel('get_mix_salty_foods_data', mixCacheKey, reqFilters)
        .then(data => {
            if (!isCurrent()) return;
            renderMixSaltyFoodsChart({...data, goal_series: {
                salty: DashboardGoals.targetSeries(goals, 'MIX', 'mix_salty', {month: filters.p_mes}),
                foods: DashboardGoals.targetSeries(goals, 'MIX', 'mix_foods', {month: filters.p_mes})
            }});
        }).catch(error => {
            AppLog.error('Erro ao carregar mix:', error);
            if (!isCurrent()) return;
            const container = document.getElementById('mixSaltyFoodsChartContainer');
            if (container) container.innerHTML = '<p class="text-xs text-red-400">Erro ao carregar mix.</p>';
        });
    await Promise.all([frequency, mix]);
}

function renderFrequencyTable(data, tableBody, tableFooter) {
    tableBody.innerHTML = '';
    tableFooter.innerHTML = '';

    const treeData = data.tree_data || [];

    if (treeData.length === 0) {
        tableBody.innerHTML = renderTableEmptyState('8', 'Nenhum dado encontrado', false, 'py-4 text-xs');
        return;
    }

    // Build hierarchy using explicit ROLLUP grp_ flags from backend
    const hierarchy = {
        name: 'PRIME',
        children: {},
        totals: { tons: 0, faturamento: 0, faturamento_prev: 0, positivacao: 0, positivacao_mensal: 0, sum_skus: 0, total_pedidos: 0, avg_monthly_freq: 0, base_total: 0, clientsWithSales: 0 }
    };

    treeData.forEach(row => {
        const filial = row.filial || 'SEM FILIAL';
        const cidade = row.cidade || 'SEM CIDADE';
        const vendedor = row.vendedor || 'SEM VENDEDOR';

        const tons = row.tons || 0;
        const faturamento = row.faturamento || 0;
        const faturamento_prev = row.faturamento_prev || 0;
        const positivacao = row.positivacao || 0;
        const positivacao_mensal = row.positivacao_mensal || 0;
        const sum_skus = row.sum_skus || 0;
        const total_pedidos = row.total_pedidos || 0;
        const base_total = row.base_total || 0;
        const avg_monthly_freq = row.avg_monthly_freq || 0;
        const clientsWithSales = (faturamento > 0) ? positivacao : 0;

        const avg_sku_pdv = row.avg_sku_pdv || 0;
        const rowData = { tons, faturamento, faturamento_prev, positivacao, positivacao_mensal, sum_skus, avg_sku_pdv, total_pedidos, avg_monthly_freq, base_total, clientsWithSales };

        // Rely strictly on ROLLUP flags
        if (row.grp_filial === 1) {
            hierarchy.totals = { ...rowData, base_total: rowData.base_total || 0, avg_monthly_freq: rowData.avg_monthly_freq || 0, avg_sku_pdv: rowData.avg_sku_pdv || 0 };
            return;
        }
        if (row.grp_cidade === 1) {
            if (!hierarchy.children[filial]) hierarchy.children[filial] = { name: filial, children: {}, totals: rowData };
            else hierarchy.children[filial].totals = rowData;
            return;
        }
        if (row.grp_vendedor === 1) {
            if (!hierarchy.children[filial]) hierarchy.children[filial] = { name: filial, children: {}, totals: {} };
            if (!hierarchy.children[filial].children[cidade]) hierarchy.children[filial].children[cidade] = { name: cidade, children: {}, totals: rowData };
            else hierarchy.children[filial].children[cidade].totals = rowData;
            return;
        }

        // Leaf Node (grp_vendedor === 0)
        if (!hierarchy.children[filial]) hierarchy.children[filial] = { name: filial, children: {}, totals: {} };
        if (!hierarchy.children[filial].children[cidade]) hierarchy.children[filial].children[cidade] = { name: cidade, children: {}, totals: {} };
        
        hierarchy.children[filial].children[cidade].children[vendedor] = {
            name: vendedor,
            ...rowData
        };
    });

    let allRowsHtml = '';
    let rowCounter = 0;

    const createRow = (node, level, parentId = null) => {
        rowCounter++;
        const id = `node-${rowCounter}`;
        const hasChildren = node.children && Object.keys(node.children).length > 0;

        const isRoot = level === 0;
        const indentClass = level === 0 ? '' : (level === 1 ? 'pl-6' : (level === 2 ? 'pl-10' : 'pl-14'));

        const dataNode = isRoot ? node.totals : (hasChildren ? node.totals : node);

        const tons = (dataNode.tons || 0) / 1000;

        let varYago = 0;
        if (dataNode.faturamento_prev > 0) {
            varYago = ((dataNode.faturamento / dataNode.faturamento_prev) - 1) * 100;
        }

        const varYagoStr = (varYago > 0 ? '+' : '') + formatPercentage(varYago, 1);
        const varYagoColor = varYago > 0 ? 'text-green-500' : (varYago < 0 ? 'text-red-500' : 'text-slate-400');
        const varYagoIcon = varYago > 0 ? '<svg class="w-4 h-4 text-green-500 inline mr-1" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-8.707l-3-3a1 1 0 00-1.414 0l-3 3a1 1 0 001.414 1.414L9 9.414V13a1 1 0 102 0V9.414l1.293 1.293a1 1 0 001.414-1.414z" clip-rule="evenodd"></path></svg>' : (varYago < 0 ? '<svg class="w-4 h-4 text-red-500 inline mr-1" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm.707 10.293a1 1 0 00-1.414 0l-3-3a1 1 0 101.414-1.414L9 14.586V11a1 1 0 10-2 0v3.586l-1.293-1.293a1 1 0 00-1.414 1.414l3 3z" clip-rule="evenodd"></path></svg>' : '');

        // SKU / PDV
        const skuPdv = dataNode.avg_sku_pdv || 0;

        // Frequencia
        const freq = dataNode.avg_monthly_freq || 0; // Orders per buying client-month.

        // % Posit
        let percPosit = 0;
        if (dataNode.base_total > 0) {
            percPosit = ((dataNode.positivacao || 0) / dataNode.base_total) * 100;
        }
        if (percPosit > 100) percPosit = 100;

        const positStr = dataNode.positivacao || 0;
        const percPositStr = formatPercentage(percPosit, 1);
        
        const rowHtml = `
            <tr class="hover:bg-white/5 transition-colors ${level > 0 ? 'hidden freq-child-row' : ''}" id="${id}" data-parent="${parentId}" data-level="${level}">
                <td class="px-2 py-2 border-b border-white/5 w-8 text-center cursor-pointer" onclick="toggleFreqNode('${id}')">
                    ${hasChildren ? '<svg id="icon-' + id + '" class="w-4 h-4 text-slate-400 inline transform transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6"></path></svg>' : ''}
                </td>
                <td class="px-2 py-2 border-b border-white/5 font-medium ${indentClass}">${escapeHtml(node.name)}</td>
                <td class="px-2 py-2 border-b border-white/5 text-right font-bold">${tons.toFixed(1)}</td>
                <td class="px-2 py-2 border-b border-white/5 text-right font-bold ${varYagoColor}">${varYagoIcon} ${escapeHtml(varYagoStr)}</td>
                <td class="px-2 py-2 border-b border-white/5 text-right font-bold">${skuPdv.toFixed(2)}</td>
                <td class="px-2 py-2 border-b border-white/5 text-right font-bold">${freq.toFixed(2)}</td>
                <td class="px-2 py-2 border-b border-white/5 text-right font-bold">${positStr}</td>
                <td class="px-2 py-2 border-b border-white/5 text-right font-bold">${percPositStr}</td>
            </tr>
        `;
        // ⚡ Bolt Optimization: Concatenate string to prevent layout thrashing and batch DOM updates
        allRowsHtml += rowHtml;

        if (hasChildren) {
            Object.values(node.children).forEach(child => createRow(child, level + 1, id));
        }

        return { tons, varYagoStr, varYagoColor, varYagoIcon, skuPdv, freq, positivacao: dataNode.positivacao || 0, percPosit };
    };

    const rootData = createRow(hierarchy, 0);

    // Render all rows at once
    tableBody.innerHTML = allRowsHtml;

    // Render footer (Totals - same as Root)
    tableFooter.innerHTML = `
        <tr>
            <td class="px-2 py-3 border-t border-white/20 w-8"></td>
            <td class="px-2 py-3 border-t border-white/20">Total</td>
            <td class="px-2 py-3 border-t border-white/20 text-right">${escapeHtml(rootData.tons.toFixed(1))}</td>
            <td class="px-2 py-3 border-t border-white/20 text-right ${rootData.varYagoColor}">${rootData.varYagoIcon} ${escapeHtml(rootData.varYagoStr)}</td>
            <td class="px-2 py-3 border-t border-white/20 text-right">${escapeHtml(rootData.skuPdv.toFixed(2))}</td>
            <td class="px-2 py-3 border-t border-white/20 text-right">${escapeHtml(rootData.freq.toFixed(2))}</td>
            <td class="px-2 py-3 border-t border-white/20 text-right">${escapeHtml(rootData.positivacao)}</td>
            <td class="px-2 py-3 border-t border-white/20 text-right">${escapeHtml(formatPercentage(rootData.percPosit, 1))}</td>
        </tr>
    `;
}

// Attach toggle function to window so onclick works
window.toggleFreqNode = function(id) {
    const icon = document.getElementById(`icon-${id}`);
    if (!icon) return;
    const path = icon.querySelector('path');
    const isExpanded = path && path.getAttribute('d') === 'M20 12H4'; // minus icon

    // Toggle icon
    if (isExpanded) {
        updateSvgPaths(icon, ['M12 6v6m0 0v6m0-6h6m-6 0H6']);
        hideChildren(id);
    } else {
        updateSvgPaths(icon, ['M20 12H4']);
        showDirectChildren(id);
    }
};

function showDirectChildren(parentId) {
    const rows = document.querySelectorAll(`tr[data-parent="${parentId}"]`);
    rows.forEach(row => {
        row.classList.remove('hidden');
    });
}

function hideChildren(parentId) {
    const rows = document.querySelectorAll(`tr[data-parent="${parentId}"]`);
    rows.forEach(row => {
        row.classList.add('hidden');
        const childIcon = document.getElementById(`icon-${row.id}`);
        if (childIcon) {
            const path = childIcon.querySelector('path');
            if (path && path.getAttribute('d') === 'M20 12H4') {
                // Collapse recursive
                updateSvgPaths(childIcon, ['M12 6v6m0 0v6m0-6h6m-6 0H6']);
            }
        }
        hideChildren(row.id);
    });
}

let frequencyChartInstance = null;
function renderFrequencyChart(data) {
    const ctx = document.getElementById('frequencyChartContainer');
    if (!ctx) return;

    // Clear existing
    ctx.innerHTML = '<canvas id="freqCanvas"></canvas>';
    const canvas = document.getElementById('freqCanvas');

    if (frequencyChartInstance) {
        frequencyChartInstance.destroy();
    }

    const chartData = data.chart_data || [];
    const currentYear = data.current_year;
    const previousYear = data.previous_year;

    updateEl('freq-chart-legend-curr', currentYear);
    updateEl('freq-chart-legend-prev', previousYear);

    const monthInitials = MONTHS_PT_INITIALS;

    const currDataArray = new Array(12).fill(null);
    const prevDataArray = new Array(12).fill(null);

    chartData.forEach(row => {
        const freq = row.total_clientes > 0 ? (row.total_pedidos / row.total_clientes) : null;
        if (row.ano == currentYear) {
            currDataArray[row.mes - 1] = freq ? parseFloat(freq.toFixed(2)) : null;
        } else if (row.ano == previousYear) {
            prevDataArray[row.mes - 1] = freq ? parseFloat(freq.toFixed(2)) : null;
        }
    });

    frequencyChartInstance = new Chart(canvas, {
        type: 'line',
        data: {
            labels: monthInitials,
            datasets: [
                {
                    label: previousYear.toString(),
                    data: prevDataArray,
                    borderColor: '#CBD5E1', // slate-300
                    backgroundColor: '#CBD5E1',
                    borderDash: [5, 5],
                    tension: 0.4,
                    borderWidth: 1.5,
                    pointRadius: 2.5,
                    pointBackgroundColor: '#CBD5E1',
                    spanGaps: true
                },
                {
                    label: currentYear.toString(),
                    data: currDataArray,
                    borderColor: '#1A73E8', // Blue
                    backgroundColor: '#1A73E8',
                    tension: 0.4,
                    borderWidth: 1.5,
                    pointRadius: 2.5,
                    pointBackgroundColor: '#1A73E8',
                    spanGaps: true
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false,
            },
            plugins: {
                legend: {
                    display: false // Use custom HTML legend
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.9)',
                    titleColor: '#fff',
                    bodyColor: '#cbd5e1',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderWidth: 1,
                    padding: 10,
                    callbacks: {
                        label: function(context) {
                            let val = context.raw;
                            if (val !== null) {
                                return context.dataset.label + ': ' + val.toFixed(2);
                            }
                            return context.dataset.label + ': -';
                        }
                    }
                },
                datalabels: {
                    display: false
                }
            },
            scales: {
                x: {
                    grid: { display: false, drawBorder: false },
                    ticks: { color: '#94a3b8', font: { size: 10 } }
                },
                y: {
                    display: false, // hide Y axis
                    min: 0,
                    grace: '10%'
                }
            }
        }
    });
}

let mixSaltyFoodsChartInstance = null;

function renderMixSaltyFoodsChart(data) {
    const container = document.getElementById('mixSaltyFoodsChartContainer');
    if (!container) {
        AppLog.warn('Container mixSaltyFoodsChartContainer não encontrado.');
        return;
    }

    // Always clear the container first
    container.innerHTML = '<canvas id="mixSaltyFoodsCanvas"></canvas>';
    const canvas = document.getElementById('mixSaltyFoodsCanvas');
    if (!canvas) {
        AppLog.warn('Canvas mixSaltyFoodsCanvas não criado.');
        return;
    }

    if (mixSaltyFoodsChartInstance) {
        mixSaltyFoodsChartInstance.destroy();
    }

    const chartData = (data && data.chart_data) ? data.chart_data : [];
    AppLog.log("Renderizando Mix Salty & Foods Chart com dados:", chartData);

    const monthInitials = MONTHS_PT_INITIALS;
    const saltyData = new Array(12).fill(null);
    const foodsData = new Array(12).fill(null);
    const ambasData = new Array(12).fill(null);

    chartData.forEach(row => {
        const monthIndex = row.mes - 1;
        if (monthIndex >= 0 && monthIndex < 12) {
            saltyData[monthIndex] = (row.total_salty !== undefined && row.total_salty !== null) ? row.total_salty : 0;
            foodsData[monthIndex] = (row.total_foods !== undefined && row.total_foods !== null) ? row.total_foods : 0;
            ambasData[monthIndex] = (row.total_ambas !== undefined && row.total_ambas !== null) ? row.total_ambas : 0;
        }
    });

    const saltySum = saltyData.reduce((a, b) => a + b, 0);
    const foodsSum = foodsData.reduce((a, b) => a + b, 0);
    const ambasSum = ambasData.reduce((a, b) => a + b, 0);

    const datasets = [
        {
            label: 'Realizado Salty',
            mixDisplayOrder: 1,
            data: saltyData,
            borderColor: '#E94356', // principal
            backgroundColor: 'rgba(233, 67, 86, 0.2)',
            tension: 0.4,
            borderWidth: 1.5,
            pointRadius: 2.5,
            pointBackgroundColor: '#F97316',
            fill: true,
            _sum: saltySum
        },
        {
            label: 'Realizado Foods',
            mixDisplayOrder: 3,
            data: foodsData,
            borderColor: '#3B82F6', // blue
            backgroundColor: 'rgba(59, 130, 246, 0.2)',
            tension: 0.4,
            borderWidth: 1.5,
            pointRadius: 2.5,
            pointBackgroundColor: '#3B82F6',
            fill: true,
            _sum: foodsSum
        },
        {
            label: 'Ambos',
            mixDisplayOrder: 4,
            data: ambasData,
            borderColor: '#A855F7', // purple
            backgroundColor: 'rgba(168, 85, 247, 0.2)',
            tension: 0.4,
            borderWidth: 1.5,
            pointRadius: 2.5,
            pointBackgroundColor: '#A855F7',
            fill: true,
            _sum: ambasSum
        }
    ];

    for (const [key, label, color] of [['salty','Meta Salty','#F97316'],['foods','Meta Foods','#3B82F6']]) {
        if (data?.goal_series?.[key]) datasets.push({label, data:data.goal_series[key], borderColor:color,
            backgroundColor:color, borderWidth:2, borderDash:[5,4], fill:false, tension:0, pointRadius:2,
            order:-1, _sum:0, mixDisplayOrder:key === 'salty' ? 0 : 2});
    }
    // Ordenar para desenhar primeiro os maiores volumes (atrás), depois os menores (na frente)
    datasets.sort((a, b) => b._sum - a._sum);

    mixSaltyFoodsChartInstance = new Chart(canvas, {
        type: 'line',
        data: {
            labels: monthInitials,
            datasets: datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false,
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    itemSort: (a, b) => a.dataset.mixDisplayOrder - b.dataset.mixDisplayOrder,
                    backgroundColor: 'rgba(15, 23, 42, 0.9)',
                    titleColor: '#fff',
                    bodyColor: '#cbd5e1',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderWidth: 1,
                    padding: 10,
                    displayColors: true
                },
                datalabels: {
                    display: false
                }
            },
            scales: {
                x: {
                    grid: { display: false, drawBorder: false },
                    ticks: { color: '#94a3b8', font: { size: 10 } }
                },
                y: {
                    display: false,
                    min: 0,
                    grace: '10%'
                }
            }
        }
    });
}

// ==========================================
// AGENDA VIEW LOGIC
// ==========================================
let isAgendaInitialized = false;
let agendaSelectedSupervisors = [];
let agendaSelectedRotas = [];
let agendaSelectedFoco = [];

let agendaFilterDebounceTimer;
const handleAgendaFilterChange = () => {
    clearTimeout(agendaFilterDebounceTimer);
    agendaFilterDebounceTimer = setTimeout(() => {
        updateAgendaView();
    }, 500);
};

window.forceSyncSheets = async () => {
    const btn = document.querySelector('button[aria-label="Atualizar Dados da Planilha"]');
    if (btn) {
        btn.disabled = true;
        btn.classList.add('opacity-50', 'cursor-not-allowed');
        const svg = btn.querySelector('svg');
        if (svg) svg.classList.add('animate-spin');
    }

    try {
        const { data, error } = await supabase.functions.invoke('sync-sheets', {
            method: 'POST'
        });

        if (error) throw new Error(error.message || 'Falha ao sincronizar dados.');
        
        window.showToast('Sucesso', 'Dados da planilha atualizados.', 'success');
        
        await loadAgendaFilters();
        await updateAgendaView();
        
    } catch (error) {
        console.error('Erro ao sincronizar:', error);
        window.showToast('Erro', 'Não foi possível atualizar os dados.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.classList.remove('opacity-50', 'cursor-not-allowed');
            const svg = btn.querySelector('svg');
            if (svg) svg.classList.remove('animate-spin');
        }
    }
};

const loadAgendaFilters = async () => {
    try {
        const { data: routeData, error } = await supabase
            .from('supervisors_routes')
            .select('supervisor, rota_dia, data_rota, foco_dia');
            
        if (error) throw error;
        
        // Populate Year
        const years = [...new Set(routeData.map(r => r.data_rota ? r.data_rota.substring(0,4) : null).filter(Boolean))].sort().reverse();
        const anoSelect = document.getElementById('agenda-ano-filter');
        if (anoSelect) {
            const currentYearStr = new Date().getFullYear().toString();
            // ⚡ Bolt Optimization: Replace document.createElement inside loop with innerHTML
            anoSelect.innerHTML = '<option value="todos" class="bg-slate-800 text-slate-200">Todos</option>' + years.map(y => {
                const isSelected = y === currentYearStr ? 'selected' : '';
                return `<option value="${escapeHtml(y)}" class="bg-slate-800 text-slate-200" ${isSelected}>${escapeHtml(y)}</option>`;
            }).join('');
            if(typeof window.enhanceSelectToCustomDropdown === 'function') window.enhanceSelectToCustomDropdown(anoSelect);
            anoSelect.addEventListener('change', handleAgendaFilterChange);
        }
        
        // Select current month by default
        const mesSelect = document.getElementById('agenda-mes-filter');
        if (mesSelect) {
            mesSelect.value = (new Date().getMonth() + 1).toString().padStart(2, '0');
            if(typeof window.enhanceSelectToCustomDropdown === 'function') window.enhanceSelectToCustomDropdown(mesSelect);
            mesSelect.addEventListener('change', handleAgendaFilterChange);
        }

        const supervisors = [...new Set(routeData.map(r => r.supervisor).filter(Boolean))].sort();
        const supBtn = document.getElementById('agenda-supervisor-filter-btn');
        const supDd = document.getElementById('agenda-supervisor-filter-dropdown');
        window.setupMultiSelect(supBtn, supDd, supDd, supervisors, agendaSelectedSupervisors, () => {});
        
        const rotas = [...new Set(routeData.map(r => r.rota_dia).filter(Boolean))].sort();
        const rotasBtn = document.getElementById('agenda-rota-filter-btn');
        const rotasDd = document.getElementById('agenda-rota-filter-dropdown');
        window.setupMultiSelect(rotasBtn, rotasDd, rotasDd, rotas, agendaSelectedRotas, () => {});

        const focos = [...new Set(routeData.map(r => r.foco_dia).filter(Boolean))].sort();
        const focoBtn = document.getElementById('agenda-foco-filter-btn');
        const focoDd = document.getElementById('agenda-foco-filter-dropdown');
        window.setupMultiSelect(focoBtn, focoDd, focoDd, focos, agendaSelectedFoco, () => {});

    } catch (err) {
        AppLog.error("Erro ao carregar filtros da Agenda:", err);
    }
};

const setupAgendaFilters = async () => {
    if (isAgendaInitialized) return;
    
    await loadAgendaFilters();

    // Clickaway setup - attach to document to capture outside clicks
    document.addEventListener('click', (e) => {
        const view = document.getElementById('agenda-view');
        if (!view || view.classList.contains('hidden')) return;

        const dropdowns = [
            document.getElementById('agenda-supervisor-filter-dropdown'),
            document.getElementById('agenda-rota-filter-dropdown'),
            document.getElementById('agenda-foco-filter-dropdown')
        ];
        const btns = [
            document.getElementById('agenda-supervisor-filter-btn'),
            document.getElementById('agenda-rota-filter-btn'),
            document.getElementById('agenda-foco-filter-btn')
        ];
        
        let anyClosed = handleDropdownsClickaway(e, dropdowns, btns);

        if (anyClosed) {
            handleAgendaFilterChange();
        }
    });

    isAgendaInitialized = true;
};

async function renderAgendaView() {
    window.showDashboardLoading('agenda-view');
    if (!isAgendaInitialized) {
        await setupAgendaFilters();
        window.showDashboardLoading('agenda-view'); // Re-assert loader
    }
    updateAgendaView();
}

async function updateAgendaView() {
    window.showDashboardLoading('agenda-view');
    
    try {
        let query = supabase.from('supervisors_routes').select('*').order('data_rota', { ascending: true });
        
        const ano = document.getElementById('agenda-ano-filter')?.value;
        if (ano && ano !== 'todos') {
            query = query.gte('data_rota', `${ano}-01-01`).lte('data_rota', `${ano}-12-31`);
        }
        
        const mesStr = document.getElementById('agenda-mes-filter')?.value;
        if (mesStr && mesStr !== 'todos') {
            const mesNum = parseInt(mesStr, 10);
            if (ano && ano !== 'todos') {
                const startDate = `${ano}-${mesNum.toString().padStart(2, '0')}-01`;
                const endDate = new Date(parseInt(ano), mesNum, 0).toISOString().split('T')[0];
                query = query.gte('data_rota', startDate).lte('data_rota', endDate);
            }
        }
        
        if (agendaSelectedSupervisors.length > 0) {
            query = query.in('supervisor', agendaSelectedSupervisors);
        }
        if (agendaSelectedRotas.length > 0) {
            query = query.in('rota_dia', agendaSelectedRotas);
        }
        if (agendaSelectedFoco.length > 0) {
            query = query.in('foco_dia', agendaSelectedFoco);
        }
        
        const { data, error } = await query;
        if (error) throw error;
        
        // Calculate KPIs
        const totalDias = data.length;
        let preenchidos = 0;
        let foco = 0;
        
        data.forEach(r => {
            // Considerado preenchido se tiver rota_dia ou foco_dia preenchidos
            if ((r.rota_dia && r.rota_dia.trim() !== '') || (r.foco_dia && r.foco_dia.trim() !== '')) {
                preenchidos++;
            }
            if (r.foco_dia && r.foco_dia.trim() !== '') {
                foco++;
            }
        });
        
        const pendentes = totalDias - preenchidos;
        
        const calcPct = (val, total) => total > 0 ? Math.round((val / total) * 100) : 0;
        
        updateEl('agenda-kpi-total-dias', formatInteger(totalDias));
        updateEl('agenda-kpi-preenchidos', formatInteger(preenchidos));
        updateEl('agenda-kpi-preenchidos-pct', `${calcPct(preenchidos, totalDias)}%`);
        
        updateEl('agenda-kpi-pendentes', formatInteger(pendentes));
        updateEl('agenda-kpi-pendentes-pct', `${calcPct(pendentes, totalDias)}%`);
        
        updateEl('agenda-kpi-foco', formatInteger(foco));
        updateEl('agenda-kpi-foco-pct', `${calcPct(foco, totalDias)}%`);
        
        // Render Table
        const tbody = document.getElementById('agenda-table-body');
        if (!tbody) return;
        
        if (data.length === 0) {
            tbody.innerHTML = renderTableEmptyState('8', 'Nenhum dado encontrado para os filtros selecionados.', false, 'p-8');
        } else {
            const getIconStatus = (isPreenchido) => {
                if (isPreenchido) {
                    return `<div class="flex items-center gap-1.5"><svg aria-hidden="true" class="w-4 h-4 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg><span class="text-emerald-400 text-xs font-medium">OK</span></div>`;
                } else {
                    return `<div class="flex items-center gap-1.5"><svg aria-hidden="true" class="w-4 h-4 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg><span class="text-red-400 text-xs font-medium">Pendente</span></div>`;
                }
            };

            const formatDate = (dateStr) => {
                if (!dateStr) return '-';
                const parts = dateStr.split('-');
                if (parts.length === 3) {
                    return `${parts[2]}/${parts[1]}/${parts[0]}`;
                }
                return dateStr;
            };

            tbody.innerHTML = data.map(r => {
                const isPreenchido = (r.rota_dia && r.rota_dia.trim() !== '') || (r.foco_dia && r.foco_dia.trim() !== '');
                const eficiencias = [
                    r.eficiencia_visita ? `Visita: ${r.eficiencia_visita}` : null,
                    r.eficiencia_rota ? `Rota: ${r.eficiencia_rota}` : null,
                    r.eficiencia_saida ? `Saída: ${r.eficiencia_saida}` : null
                ].filter(Boolean).join(' | ');

                return `
                    <tr class="border-b border-white/5 hover:bg-white/5 transition-colors">
                        <td class="p-3 align-middle text-sm text-slate-300 whitespace-nowrap">${escapeHtml(formatDate(r.data_rota))}</td>
                        <td class="p-3 align-middle text-sm text-slate-400 capitalize">${escapeHtml(r.dia_semana || '-')}</td>
                        <td class="p-3 align-middle">${getIconStatus(isPreenchido)}</td>
                        <td class="p-3 align-middle text-sm font-medium text-white">${escapeHtml(r.supervisor || '-')}</td>
                        <td class="p-3 align-middle text-sm text-slate-300">
                            ${escapeHtml(r.acompanhado_dia_nome || '-')}
                            ${r.acompanhado_dia_codigo ? `<span class="text-xs text-slate-500 block">Cod: ${escapeHtml(r.acompanhado_dia_codigo)}</span>` : ''}
                        </td>
                        <td class="p-3 align-middle text-sm text-blue-400 font-medium">${escapeHtml(r.rota_dia || '-')}</td>
                        <td class="p-3 align-middle text-sm text-purple-400 max-w-xs" title="${escapeHtml(r.foco_dia || '')}">
                            <div class="line-clamp-2">${escapeHtml(r.foco_dia || '-')}</div>
                        </td>
                        <td class="p-3 align-middle text-xs text-slate-400 text-right max-w-[200px]" title="${escapeHtml(eficiencias)}">
                            <div class="truncate">${escapeHtml(eficiencias || '-')}</div>
                        </td>
                    </tr>
                `;
            }).join('');
        }

    } catch (err) {
        AppLog.error("Erro ao carregar dados da Agenda:", err);
    } finally {
        window.hideDashboardLoading('agenda-view');
    }
}


// --- CITIES POSITIVITY TABLE & IBGE SYNC ---
async function syncIbgePopulations() {
    try {
        const { data: cities, error } = await supabase
            .from('config_city_branches')
            .select('id, cidade, population, population_updated_at');
        
        if (error) {
            AppLog.error('Error fetching cities for IBGE sync:', error);
            return;
        }

        if (!cities || cities.length === 0) return;

        const now = new Date();
        const staleCities = cities.filter(c => !c.population_updated_at || (now - new Date(c.population_updated_at)) > (60 * 24 * 60 * 60 * 1000));
        
        if (staleCities.length === 0) return; // All up to date
        
        AppLog.info(`Syncing population for ${staleCities.length} cities via IBGE...`);
        
        // Fetch from IBGE (Bahia -> 29, using the most recent census 2022 aggregate 4709)
        const response = await fetch('https://servicodados.ibge.gov.br/api/v3/agregados/6579/periodos/2025/variaveis/9324?localidades=N6[N3[29]]');
        if (!response.ok) throw new Error('Failed to fetch IBGE data');
        const data = await response.json();
        
        if (!data || !data[0] || !data[0].resultados || !data[0].resultados[0] || !data[0].resultados[0].series) {
             throw new Error('Unexpected IBGE data format');
        }

        const ibgeSeries = data[0].resultados[0].series;
        const normalizeStr = (str) => str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
        
        const updates = [];

        // Create a lookup map for O(1) retrieval
        const ibgeMap = new Map();
        for (const s of ibgeSeries) {
            let ibgeName = normalizeStr(s.localidade.nome);
            if (ibgeName.endsWith(" - BA")) {
                ibgeName = ibgeName.substring(0, ibgeName.length - 5);
            }
            ibgeMap.set(ibgeName, s);
        }

        for (const city of staleCities) {
            const normalizedCityName = normalizeStr(city.cidade);
            // find in IBGE map
            const ibgeMatch = ibgeMap.get(normalizedCityName);

            if (ibgeMatch && ibgeMatch.serie && ibgeMatch.serie['2025']) {
                updates.push({
                    id: city.id,
                    cidade: city.cidade,
                    population: parseInt(ibgeMatch.serie['2025'], 10) || 0,
                    population_updated_at: new Date().toISOString()
                });
            } else {
                 updates.push({
                    id: city.id,
                    cidade: city.cidade,
                    population_updated_at: new Date().toISOString() // mark as updated even if not found to prevent constant retries
                });
            }
        }

        if (updates.length > 0) {
            // Upsert in batches of 100 to avoid limits
            const BATCH_SIZE = 100;
            for (let i = 0; i < updates.length; i += BATCH_SIZE) {
                const batch = updates.slice(i, i + BATCH_SIZE);
                const { error: upsertErr } = await supabase.from('config_city_branches').upsert(batch, { onConflict: 'id' });
                if (upsertErr) AppLog.error('Error updating IBGE populations batch:', upsertErr);
            }
            AppLog.info('IBGE population sync completed.');
        }

    } catch(e) {
        AppLog.error('Error in syncIbgePopulations', e);
    }
}


});


// Presentation Module
// Handles the fetching, AI analysis, and PPT/Docx generation for Closing Presentations.

window.initPresentationLogic = function() {};
// --- GOALS VIEW LOGIC ---
let goalsData = null;
let globalRcaCodeByName = new Map();
let globalRcaNameByCode = new Map();
let globalSupervisors = new Set();
let savedMetas = [];
let pendingImportUpdates = [];
let importTablePage = 1;
const importTablePageSize = 15;
let currentGoalsAno = new Date().getFullYear();
let currentGoalsMes = new Date().getMonth() + 1; // Current Month

        function parseGoalsSvStructure(text) {
            const includeHierarchy = arguments[1]?.includeHierarchy === true;
            const pendingChildren = new Set();
            console.log("[Parser] Iniciando parse...");
            const lines = text.replace(/[\r\n]+$/, '').split(/\r?\n/);
            if (lines.length === 0) return null;

            // 1. Detect Delimiter (Heuristic)
            const firstLine = lines[0];
            let delimiter = '\t';
            if (firstLine.includes('\t')) delimiter = '\t';
            else if (firstLine.includes(';')) delimiter = ';';
            else if (firstLine.includes(',') && lines.length > 1) delimiter = ',';
            // Fallback for space separated copy-paste if single line has spaces
            else if (firstLine.trim().split(/\s{2,}/).length > 1) delimiter = /\s{2,}/; // At least 2 spaces

            console.log("[Parser] Delimitador detectado:", delimiter);

            const rows = lines.map(line => {
                // If delimiter is regex, use split directly
                if (delimiter instanceof RegExp) return line.trim().split(delimiter);
                return line.split(delimiter);
            });

            console.log(`[Parser] Linhas encontradas: ${rows.length}`);

            // 2. Identify Header Rows and Construct ColMap
            const colMap = {};
            let dataStartRow = 0;

            // We now use globalRcaNameByCode, globalRcaCodeByName, and globalSupervisors
            // which are populated when renderGoalsView fetches goalsData.


            if (rows.length >= 3) {
                // Standard logic: Rows 0, 1, 2
                const startRow = 0;

                const header0 = rows[startRow].map(h => h ? h.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase() : '');
                const header1 = rows[startRow + 1].map(h => h ? h.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase() : '');
                const header2 = rows[startRow + 2].map(h => h ? h.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase() : '');

                console.log("[Parser] Header 0:", header0.join('|'));
                console.log("[Parser] Header 1:", header1.join('|'));
                console.log("[Parser] Header 2:", header2.join('|'));

                let currentCategory = null;
                let currentMetric = null;

                // Map Headers
                for (let i = 0; i < header0.length; i++) {
                    if (header0[i]) currentCategory = header0[i];
                    if (header1[i]) currentMetric = header1[i];
                    let subMetric = header2[i]; // Meta, Ajuste, etc.
                    if (currentCategory && /P[ED]*EV/.test(currentCategory) && currentMetric === 'META' && !subMetric) subMetric = 'META';

                    if (currentCategory && subMetric) {
                        if (subMetric === 'AJ.' || subMetric === 'AJ') subMetric = 'AJUSTE';

                        let catKey = currentCategory;
                        // Normalize Category Names to IDs (Fuzzy Matching)
                        if (/^N.O EXTRUSADOS$/.test(catKey)) catKey = '708';
                        else if (catKey.includes('EXTRUSADOS')) catKey = '707';
                        else if (catKey.includes('TORCIDA')) catKey = '752';
                        else if (catKey.includes('TODDYNHO')) catKey = '1119_TODDYNHO';
                        else if (catKey.includes('TODDY')) catKey = '1119_TODDY';
                        else if (catKey.includes('QUAKER') || catKey.includes('KEROCOCO')) catKey = '1119_QUAKER_KEROCOCO';
                        else if (catKey === 'KG ELMA') catKey = 'tonelada_elma';
                        else if (catKey === 'KG FOODS') catKey = 'tonelada_foods';
                        else if (catKey === 'TOTAL ELMA') catKey = 'total_elma';
                        else if (catKey === 'TOTAL FOODS') catKey = 'total_foods';
                        else if (catKey === 'MIX SALTY') catKey = 'mix_salty';
                        else if (catKey === 'MIX FOODS') catKey = 'mix_foods';
                        else if (/P[ED]*EV/.test(catKey)) catKey = 'pedev';
                        else if (catKey === 'PEPSICO_ALL_POS' || catKey === 'PEPSICO_ALL' || catKey === 'GERAL') catKey = 'pepsico_all';

                        let metricKey = 'OTHER';
                        if (currentMetric === 'FATURAMENTO' || currentMetric === 'MEDIA TRIM.') metricKey = 'FAT';
                        else if (currentMetric === 'POSITIVAÇÃO' || currentMetric === 'POSITIVACAO' || currentMetric.includes('POSITIVA')) metricKey = 'POS';
                        else if (currentMetric === 'TONELADA' || currentMetric === 'META KG') metricKey = 'VOL';
                        else if (catKey === 'pedev') metricKey = 'POS';
                        else if (currentMetric === 'META MIX' || currentMetric === 'MIX' || currentMetric === 'QTD') metricKey = 'MIX';

                        const key = `${catKey}_${metricKey}_${subMetric}`;
                        colMap[key] = i;
                    }
                }

                dataStartRow = startRow + 3;
            } else {
                console.warn("[Parser] Menos de 3 linhas. Tentando modo simplificado...");
                // Simplified Mode: Hardcoded Column Map based on Standard Export
                // Columns structure matches exportGoalsSvXLSX

                let colIdx = 2; // Start after Vendedor (Index 2)
                const addKeys = (cat, keys) => {
                    keys.forEach((k, i) => {
                        if (k) colMap[`${cat}_${k}`] = colIdx + i;
                    });
                    colIdx += keys.length;
                };

                // 1. TOTAL ELMA (Standard Agg)
                addKeys('total_elma', ['FAT_META', 'FAT_AJUSTE', 'POS_META', 'POS_AJUSTE']);
                // 2. EXTRUSADOS (707)
                addKeys('707', ['FAT_META', 'FAT_AJUSTE', 'POS_META', 'POS_AJUSTE']);
                // 3. NÃO EXTRUSADOS (708)
                addKeys('708', ['FAT_META', 'FAT_AJUSTE', 'POS_META', 'POS_AJUSTE']);
                // 4. TORCIDA (752)
                addKeys('752', ['FAT_META', 'FAT_AJUSTE', 'POS_META', 'POS_AJUSTE']);
                // 5. KG ELMA (tonnage)
                addKeys('tonelada_elma', [null, 'VOL_VOLUME', 'VOL_AJUSTE']);
                // 6. MIX SALTY (mix)
                addKeys('mix_salty', [null, 'MIX_META', 'MIX_AJUSTE']);

                // 7. TOTAL FOODS (Standard Agg)
                addKeys('total_foods', ['FAT_META', 'FAT_AJUSTE', 'POS_META', 'POS_AJUSTE']);
                // 8. TODDYNHO (1119_TODDYNHO)
                addKeys('1119_TODDYNHO', ['FAT_META', 'FAT_AJUSTE', 'POS_META', 'POS_AJUSTE']);
                // 9. TODDY (1119_TODDY)
                addKeys('1119_TODDY', ['FAT_META', 'FAT_AJUSTE', 'POS_META', 'POS_AJUSTE']);
                // 10. QUAKER/KEROCOCO
                addKeys('1119_QUAKER_KEROCOCO', ['FAT_META', 'FAT_AJUSTE', 'POS_META', 'POS_AJUSTE']);
                // 11. KG FOODS (tonnage)
                addKeys('tonelada_foods', [null, 'VOL_VOLUME', 'VOL_AJUSTE']);
                // 12. MIX FOODS (mix)
                addKeys('mix_foods', [null, 'MIX_META', 'MIX_AJUSTE']);

                // 13. GERAL (pepsico_all)
                addKeys('pepsico_all', [null, 'FAT_META', 'VOL_META', 'POS_META']);

                // 14. PEDEV
                addKeys('pedev', ['POS_META']);

                dataStartRow = 0; // Parse all rows
            }

            const updates = [];
            const summedUpdates = new Map();

            const parseImportValue = (rawStr) => {
                if (!rawStr) return NaN;
                let clean = String(rawStr).trim().toUpperCase().replace(/[^0-9,.-]/g, '');
                if (!clean) return NaN;

                const dotIdx = clean.lastIndexOf('.');
                const commaIdx = clean.lastIndexOf(',');
                
                if (dotIdx > -1 && commaIdx > -1) {
                    if (dotIdx > commaIdx) clean = clean.replace(/,/g, ''); 
                    else clean = clean.replace(/\./g, '').replace(',', '.');
                } else if (commaIdx > -1) {
                    // Has comma, no dot. Assume comma is decimal in Brazil
                    // However, if the user exported raw CSV without decimals for thousands (e.g. 1,234 meaning 1234)
                    // it is highly ambiguous. In this system, we mostly use Brazilian format (1,234 is 1.234)
                    // We remove the old /,\d{3}$/ check because volume is often 3 decimals (e.g., 2,600 kg = 2.6).
                    clean = clean.replace(',', '.');
                } else if (dotIdx > -1) {
                    // Has dot, no comma.
                    // If it has multiple dots, they are definitely thousands separators.
                    if (clean.split('.').length > 2) {
                        clean = clean.replace(/\./g, '');
                    } else {
                        // Single dot. In raw Excel data or standard floats (e.g., 1359.041), this is a decimal point.
                        // We DO NOT remove it. Removing it would inflate the value 1000x for volume.
                    }
                }
                return parseFloat(clean);
            };
            // Identify Vendor Column Index (Name)
            // Usually Index 1 (Code, Name, ...)
            // We scan first few rows to find valid seller names
            let nameColIndex = 1; 
            // Basic Heuristic: If col 0 looks like a name and col 1 is number, maybe it's col 0.
            // But standard template is [Code, Name, ...]. We stick to 1 for now or 0 if 1 is empty.

            for (let i = dataStartRow; i < rows.length; i++) {
                const row = rows[i];
                if (!row || row.length < 2) continue;

                // Try col 1 for name, fallback to col 0 if col 1 is empty/numeric
                let sellerName = row[1];
                let sellerCodeCandidate = row[0]; // Candidate for Code

                if (!sellerName || !isNaN(parseImportValue(sellerName))) {
                     // If col 1 is number, maybe col 0 is name? Or col 2?
                     // Standard: Col 0 = Code, Col 1 = Name.
                     if (row[0] && isNaN(parseImportValue(row[0]))) {
                         sellerName = row[0];
                         sellerCodeCandidate = null; // Name is in Col 0
                     }
                }

                if (!sellerName) continue; 
                
                // Ignore subtotal rows; BALCAO code 53 is an individual seller.
                const upperName = sellerName.normalize('NFD').replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
                
                const rawCode = String(sellerCodeCandidate || '').trim();
                const isBalcaoSeller = upperName === 'BALCAO' && Number(rawCode) === 53;
                const level = /^(GV|GERAL)$/i.test(rawCode) || upperName === 'GERAL PRIME' ? 'empresa'
                    : ['12','21','8','SV','SV2','BALCAO'].includes(rawCode.toUpperCase()) || upperName.includes('SUPERVISOR') ? 'supervisor' : 'vendedor';
                if (['VENDEDOR','NOME','CODIGO'].includes(upperName)) continue;
                if (!includeHierarchy && level !== 'vendedor') continue;
                if (includeHierarchy && !rawCode) throw new Error(`Linha ${i + 1}: código obrigatório.`);
                if (includeHierarchy && level === 'supervisor') {
                    for (const child of pendingChildren) child.supervisor_codigo = rawCode;
                    pendingChildren.clear();
                }

                // --- RESOLUTION LOGIC: Normalize Seller Name to System Canonical Name ---
                let canonicalName = null;

                // 1. Try by Code (Col 0)
                if (sellerCodeCandidate) {
                    const parsedCode = parseImportValue(sellerCodeCandidate);
                    if (!isNaN(parsedCode)) {
                        const codeStr = String(parsedCode);
                        if (globalRcaNameByCode.has(codeStr)) {
                            canonicalName = globalRcaNameByCode.get(codeStr);
                        }
                    }
                }

                // 2. Try by Name (Fuzzy/Case-Insensitive)
                if (!canonicalName) {
                    // Iterate existing system names to find case-insensitive match
                    for (const [sysName, sysCode] of globalRcaCodeByName) {
                         const sysUpper = sysName.normalize('NFD').replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
                         if (sysUpper === upperName) {
                             canonicalName = sysName;
                             break;
                         }
                    }
                }

                const finalSellerName = level === 'vendedor' ? (canonicalName || sellerName) : sellerName;

                // 2. Dynamic Supervisor Check
                // If the name is a known Supervisor (key in rcasBySupervisor), ignore it.
                // Assuming supervisors are not also sellers in this context (or we only want leaf sellers).
                if (!includeHierarchy && !isBalcaoSeller && (globalSupervisors.has(finalSellerName) || globalSupervisors.has(finalSellerName.toUpperCase()))) {
                    continue;
                }
                // ------------------------------------------------

                // Multiple rows can be separate portfolios assigned to the same seller.
                const addUpdate = (type, category, val) => {
                    const code = sellerCodeCandidate || globalRcaCodeByName.get(finalSellerName) || finalSellerName;
                    const key = JSON.stringify([level, String(code), category, type]);
                    const previous = summedUpdates.get(key);
                    if (!Number.isFinite(val) || val < 0) throw new Error(`Linha ${i + 1}: meta inválida.`);
                    const metric = {rev:'FAT',vol:'VOL',pos:'POS',mix:'MIX'}[type];
                    const source = {linha:i + 1, coluna:(selectedColumns[`${category}_${metric}`] ?? -1) + 1, valor:val};
                    if (previous) { previous.val += val; if (includeHierarchy) previous.origem.push(source); }
                    else {
                        const update = { type, seller: finalSellerName, codusur: String(code), category, val };
                        if (includeHierarchy) {
                            update.nivel = level;
                            update.codigo_entidade = String(code);
                            update.origem = [source];
                            if (level === 'vendedor') pendingChildren.add(update);
                        }
                        summedUpdates.set(key, update);
                        updates.push(update);
                    }
                };

                const selectedColumns = {};
                // Helper to get value with priority: Adjust > Meta
                const getPriorityValue = (cat, metric) => {
                    // 1. Try AJUSTE
                    let idx = colMap[`${cat}_${metric}_AJUSTE`];
                    if (idx !== undefined && row[idx] !== undefined && row[idx] !== null && String(row[idx]).trim() !== '') {
                        const val = parseImportValue(row[idx]);
                        if (!isNaN(val)) { selectedColumns[`${cat}_${metric}`] = idx; return val; }
                        throw new Error(`Linha ${i + 1}, coluna ${idx + 1}: valor inválido.`);
                    }
                    // 2. Try META
                    idx = colMap[`${cat}_${metric}_META`];
                    if (idx !== undefined && row[idx] !== undefined && row[idx] !== null && String(row[idx]).trim() !== '') {
                        const val = parseImportValue(row[idx]);
                        if (!isNaN(val)) { selectedColumns[`${cat}_${metric}`] = idx; return val; }
                        throw new Error(`Linha ${i + 1}, coluna ${idx + 1}: valor inválido.`);
                    }
                    // KG blocks label the unadjusted target as Volume, not Meta.
                    idx = colMap[`${cat}_${metric}_VOLUME`];
                    if (idx !== undefined) { selectedColumns[`${cat}_${metric}`] = idx; return parseImportValue(row[idx]); }
                    return NaN;
                };

                // 1. Revenue
                const revCats = ['total_elma', 'total_foods', 'pepsico_all', '707', '708', '752', '1119_TODDYNHO', '1119_TODDY', '1119_QUAKER_KEROCOCO'];
                revCats.forEach(cat => {
                    const val = getPriorityValue(cat, 'FAT');
                    if (!isNaN(val)) addUpdate('rev', cat, val);
                });

                // 2. Volume
                // Metas de Volume são importadas pelos Totais (KG ELMA / KG FOODS) e distribuídas automaticamente
                const volCats = ['tonelada_elma', 'tonelada_foods', 'pepsico_all'];
                volCats.forEach(cat => {
                    const val = getPriorityValue(cat, 'VOL');
                    if (!isNaN(val)) addUpdate('vol', cat, val);
                });

                // 3. Positivation
                const posCats = ['pedev', 'pepsico_all', 'total_elma', 'total_foods', '707', '708', '752', '1119_TODDYNHO', '1119_TODDY', '1119_QUAKER_KEROCOCO'];
                posCats.forEach(cat => {
                    const val = getPriorityValue(cat, 'POS');
                    if (!isNaN(val)) addUpdate('pos', cat, Math.round(val));
                });

                // 4. Mix
                const mixCats = ['mix_salty', 'mix_foods'];
                mixCats.forEach(cat => {
                    const val = getPriorityValue(cat, 'MIX');
                    if (!isNaN(val)) addUpdate('mix', cat, Math.round(val));
                });
            }
            updates.forEach(update => { update.val = Math.round(update.val * 1000000) / 1000000; });
            return updates;
        }

        // --- Event Listeners for Import ---
        
    // Growth Input Listeners
    const inputGrowth = document.getElementById('goals-growth-input');
    const saveGrowthBtn = document.getElementById('goals-growth-save-btn');
    
    if (inputGrowth && saveGrowthBtn) {
        // Prevent duplicate listeners
        if (!saveGrowthBtn.dataset.listenerAttached) {
            saveGrowthBtn.dataset.listenerAttached = 'true';
            
            inputGrowth.addEventListener('input', () => {
                inputGrowth.dataset.dirty = 'true';
                saveGrowthBtn.classList.remove('disabled:opacity-50');
                saveGrowthBtn.disabled = false;
            });
            
            saveGrowthBtn.addEventListener('click', async () => {
                const val = parseFloat(inputGrowth.value);
                if (isNaN(val)) {
                    alert('Por favor, insira um percentual válido.');
                    return;
                }
                
                if (confirm(`Deseja alterar a estimativa de crescimento do ano para ${val}%?`)) {
                    try {
                        saveGrowthBtn.disabled = true;
                        saveGrowthBtn.textContent = 'Salvando...';
                        const ano = document.getElementById('goals-filter-ano').value;
                        const { error } = await supabase.rpc('save_meta_crescimento', {
                            p_ano: parseInt(ano),
                            p_percentual: val
                        });
                        
                        if (error) throw error;
                        
                        clearGoalsQueryCache();
                        inputGrowth.dataset.dirty = '';
                        await renderGoalsChart(ano, window.goalsMultiFilters || {});
                    } catch (error) {
                        console.error('Error saving growth:', error);
                        alert('Erro ao salvar o percentual.');
                    } finally {
                        saveGrowthBtn.textContent = 'Aplicar';
                        saveGrowthBtn.disabled = false;
                    }
                }
            });
        }
    }

        const importBtn = document.getElementById('goals-sv-import-btn');
        const importModal = document.getElementById('import-goals-modal');
        const importCloseBtn = document.getElementById('import-goals-close-btn');
        const importCancelBtn = document.getElementById('import-goals-cancel-btn');
        const importAnalyzeBtn = document.getElementById('import-goals-analyze-btn');
        const importConfirmBtn = document.getElementById('import-goals-confirm-btn');
        const importTextarea = document.getElementById('import-goals-textarea');
        const analysisContainer = document.getElementById('import-analysis-container');
        const analysisBody = document.getElementById('import-analysis-table-body');
        const analysisBadges = document.getElementById('import-summary-badges');
            const importPaginationControls = document.createElement('div');
            importPaginationControls.id = 'import-pagination-controls';
            importPaginationControls.className = 'flex justify-between items-center mt-4 hidden';
            importPaginationControls.innerHTML = `
                <button id="import-prev-page-btn" class="bg-slate-700 border border-slate-600 hover:bg-slate-600 text-slate-300 font-bold py-2 px-4 rounded-lg disabled:opacity-50 text-xs" disabled>Anterior</button>
                <span id="import-page-info-text" class="text-slate-400 text-xs">Página 1 de 1</span>
                <button id="import-next-page-btn" class="bg-slate-700 border border-slate-600 hover:bg-slate-600 text-slate-300 font-bold py-2 px-4 rounded-lg disabled:opacity-50 text-xs" disabled>Próxima</button>
            `;
            // Insert after table container (which is inside analysisContainer -> div.bg-slate-900)
            // analysisContainer contains a header div, result div, and then the table container div.
            // We need to find the table container.
            
        pendingImportUpdates = [];

            function renderImportTable() {
                if (!analysisBody) return;
                analysisBody.innerHTML = '';
                
                const totalPages = Math.ceil(pendingImportUpdates.length / importTablePageSize);
                if (importTablePage > totalPages && totalPages > 0) importTablePage = totalPages;
                if (totalPages === 0) importTablePage = 1;

                const start = (importTablePage - 1) * importTablePageSize;
                const end = start + importTablePageSize;
                const pageItems = pendingImportUpdates.slice(start, end);

                const formatGoalValue = (val, type) => {
                    if (type === 'rev') return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
                    if (type === 'vol') return val.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' Kg';
                    return Math.round(val).toString();
                };

                // ⚡ Bolt Optimization: Use map and join for faster DOM rendering and avoid appendChild in loop
                analysisBody.innerHTML = pageItems.map(u => {
                    const newValStr = formatGoalValue(u.val, u.type);

                    const sellerCode = u.codigo_entidade || u.codusur || '-';

                    let displayCategory = u.category;
                    if (u.type === 'pos') displayCategory += '_POS';

                    return `
                        <tr>
                            <td class="px-4 py-2 text-xs text-slate-300">${escapeHtml(String(sellerCode))}</td>
                            <td class="px-4 py-2 text-xs text-slate-400">${escapeHtml(u.seller)} <span class="text-slate-500">(${u.nivel || 'vendedor'})</span></td>
                            <td class="px-4 py-2 text-xs text-blue-300">${displayCategory}</td>
                            <td class="px-4 py-2 text-xs text-white font-bold font-mono text-right">${newValStr}</td>
                            <td class="px-4 py-2 text-center text-xs"><span class="px-2 py-1 rounded-full bg-blue-900/50 text-blue-200 text-[10px]">Importar</span></td>
                        </tr>
                    `;
                }).join('');

                // Update Pagination Controls
                const prevBtn = document.getElementById('import-prev-page-btn');
                const nextBtn = document.getElementById('import-next-page-btn');
                const infoText = document.getElementById('import-page-info-text');
                const paginationContainer = document.getElementById('import-pagination-controls');

                if (paginationContainer) {
                    if (pendingImportUpdates.length > importTablePageSize) {
                        paginationContainer.classList.remove('hidden');
                        if(infoText) infoText.textContent = `Página ${importTablePage} de ${totalPages}`;
                        if(prevBtn) prevBtn.disabled = importTablePage === 1;
                        if(nextBtn) nextBtn.disabled = importTablePage === totalPages;
                    } else {
                        paginationContainer.classList.add('hidden');
                    }
                }
            }

        if (importBtn && importModal) {
            const dropZone = document.getElementById('import-drop-zone');
            const fileInput = document.getElementById('import-goals-file');

            // Inject Pagination Controls into Analysis Container if not present
            if (!document.getElementById('import-pagination-controls')) {
                const tableContainer = analysisContainer.querySelector('.bg-slate-900.rounded-lg.border.border-slate-700');
                if (tableContainer) {
                    tableContainer.parentNode.insertBefore(importPaginationControls, tableContainer.nextSibling);
                }
            }

            // Bind Pagination Listeners
            const prevBtn = document.getElementById('import-prev-page-btn');
            const nextBtn = document.getElementById('import-next-page-btn');
            
            if (prevBtn) {
                prevBtn.addEventListener('click', () => {
                    if (importTablePage > 1) {
                        importTablePage--;
                        renderImportTable();
                    }
                });
            }
            if (nextBtn) {
                nextBtn.addEventListener('click', () => {
                    const totalPages = Math.ceil(pendingImportUpdates.length / importTablePageSize);
                    if (importTablePage < totalPages) {
                        importTablePage++;
                        renderImportTable();
                    }
                });
            }

            importBtn.addEventListener('click', () => {
                importModal.classList.remove('hidden');
                importTextarea.value = '';
                analysisContainer.classList.add('hidden');
                importConfirmBtn.disabled = true;
                importConfirmBtn.classList.add('opacity-50', 'cursor-not-allowed');
                
                // Reset File Input
                if (fileInput) fileInput.value = '';
                if (dropZone) {
                    dropZone.classList.remove('bg-white/10', 'border-teal-500');
                    dropZone.innerHTML = `
                        <svg class="w-12 h-12 text-slate-400 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"></path>
                        </svg>
                        <p class="text-slate-300 font-medium mb-2">Arraste e solte o arquivo Excel aqui</p>
                        <p class="text-slate-500 text-sm mb-4">ou</p>
                        <label for="import-goals-file" class="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-6 rounded-lg cursor-pointer transition-colors shadow-lg">
                            Selecionar Arquivo
                        </label>
                        <p class="text-xs text-slate-500 mt-4">Formatos suportados: .xlsx, .xls, .csv</p>
                    `;
                }
            });

            const closeModal = () => {
                importModal.classList.add('hidden');
            };

            importCloseBtn.addEventListener('click', closeModal);
            importCancelBtn.addEventListener('click', closeModal);

        }

            function resolveGoalCategory(category) {
                // Returns list of leaf categories and metric type hint if needed
                if (category === 'tonelada_elma') return ['707', '708', '752'];
                if (category === 'tonelada_foods') return ['1119_TODDYNHO', '1119_TODDY', '1119_QUAKER_KEROCOCO'];
                if (category === 'total_elma') return ['707', '708', '752'];
                if (category === 'total_foods') return ['1119_TODDYNHO', '1119_TODDY', '1119_QUAKER_KEROCOCO'];
                return [category];
            }

            function getSellerCurrentGoal(sellerName, category, type) {
                const sellerCode = globalRcaCodeByName ? globalRcaCodeByName.get(sellerName) : null;
                if (!sellerCode) return 0;

                // No dashboard de Evolução, as metas atuais vêm de public.metas_sv
                // e já estão carregadas em savedMetas pelo renderGoalsView().
                const metricByType = {
                    rev: 'FAT',
                    vol: 'VOL',
                    pos: 'POS',
                    mix: 'MIX'
                };
                const metric = metricByType[type];
                if (!metric) return 0;

                const saved = (savedMetas || []).find(m => {
                    const sameSeller =
                        String(m.codusur || '') === String(sellerCode) ||
                        String(m.vendedor_nome || '').trim().toUpperCase() === String(sellerName || '').trim().toUpperCase();
                    return sameSeller && m.categoria === category && m.metrica === metric;
                });

                if (saved && saved.valor_ajuste !== null && saved.valor_ajuste !== undefined) {
                    const parsed = Number(saved.valor_ajuste);
                    return Number.isFinite(parsed) ? parsed : 0;
                }

                // Se ainda não existe meta salva, usa como referência a base calculada da tela.
                const seller = goalsData && Array.isArray(goalsData.sellers)
                    ? goalsData.sellers.find(s => String(s.codusur) === String(sellerCode))
                    : null;
                if (!seller) return 0;

                const categoryToPrefix = {
                    'total_elma': 'elma',
                    '707': '707',
                    '708': '708',
                    '752': '752',
                    'total_foods': 'foods',
                    '1119_TODDYNHO': 'toddynho',
                    '1119_TODDY': 'toddy',
                    '1119_QUAKER_KEROCOCO': 'quaker_kerococo',
                    'tonelada_elma': 'elma',
                    'tonelada_foods': 'foods',
                    'mix_salty': 'salty',
                    'mix_foods': 'foods'
                };
                const prefix = categoryToPrefix[category];

                if (type === 'rev' && prefix) {
                    return Number(seller[`total_fat_${prefix}`] || 0) / 3;
                }
                if (type === 'vol' && prefix) {
                    return Number(seller[`total_vol_${prefix}`] || 0) / 3;
                }
                if (type === 'pos' && prefix) {
                    return Math.round(Number(seller[`sum_pos_${prefix}`] || 0) / 3);
                }
                if (type === 'mix' && prefix) {
                    return Math.round(Number(seller[`sum_mix_${prefix}`] || 0) / 3);
                }

                // GERAL/pepsico_all não possui equivalente mensal direto na base comparativa;
                // sem meta salva, a prévia deve mostrar 0 em vez de depender de estruturas
                // inexistentes herdadas do DASHBOARD-PROMOTORES.
                return 0;
            }

let goalsChartInstance = null;
let goalsBranchOptions = [];
let currentGoalsMetric = 'fat'; // fat, vol, pos, salty, foods
window.goalsMultiFilters = window.goalsMultiFilters || {
    filiais: [],
    fornecedores: [],
    supervisores: [],
    vendedores: [],
    categorias: []
};

const goalsQueryCache = new Map();
let goalsViewRequest = 0;
let goalsChartRequest = 0;
let goalsViewAbortController = null;
let goalsChartAbortController = null;

function clearGoalsQueryCache() {
    goalsQueryCache.clear();
}

// Deduplicate concurrent reads and reuse annual data when only the table month changes.
function fetchGoalsQuery(name, args, { signal } = {}) {
    const normalized = Object.fromEntries(Object.entries(args).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => [key, Array.isArray(value) ? [...value].sort() : value]));
    const key = JSON.stringify([name, normalized]);
    const cached = goalsQueryCache.get(key);
    if (cached && cached.expires > Date.now() && (!signal || cached.settled)) return cached.promise;
    if (goalsQueryCache.size > 40) goalsQueryCache.clear();
    // Each cancellable read owns its request. A newer selection can stop stale
    // work, while a completed result remains reusable for repeated selections.
    let request = supabase.rpc(name, args);
    if (signal && typeof request.abortSignal === 'function') request = request.abortSignal(signal);
    const entry = { expires: Date.now() + 30000, promise: null, settled: false };
    entry.promise = Promise.resolve(request).then(result => {
        entry.settled = true;
        if (result.error && goalsQueryCache.get(key) === entry) goalsQueryCache.delete(key);
        return result;
    }, error => {
        if (goalsQueryCache.get(key) === entry) goalsQueryCache.delete(key);
        throw error;
    });
    goalsQueryCache.set(key, entry);
    return entry.promise;
}

function setupGoalsDetailToggle() {
    const button = document.getElementById('goals-details-toggle');
    if (!button || button.dataset.listenerAttached) return;
    button.dataset.listenerAttached = 'true';
    button.addEventListener('click', () => {
        const expanded = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(expanded));
        document.getElementById('goals-details-panel').classList.toggle('hidden', !expanded);
        document.getElementById('goals-details-label').textContent = expanded
            ? 'Ocultar tabela de metas detalhada' : 'Ver tabela de metas detalhada';
        document.getElementById('goals-details-chevron').classList.toggle('rotate-180', expanded);
        if (expanded) renderGoalsView({ tableOnly: true });
        else ++goalsViewRequest;
    });
}

async function renderGoalsView({ tableOnly = false, forceDetails = false } = {}) {
    goalsViewAbortController?.abort();
    const abortController = new AbortController();
    goalsViewAbortController = abortController;
    const requestId = ++goalsViewRequest;
    setupGoalsDetailToggle();
    const tableHead = document.getElementById('goals-table-head');
    const tableBody = document.getElementById('goals-table-body');
    const loading = document.getElementById('goals-loading');
    
    const anoSelect = document.getElementById('goals-filter-ano');
    const mesSelect = document.getElementById('goals-filter-mes');
    let filters = DashboardGoals.normalizeGoalsFilters(window.goalsMultiFilters, typeof goalsBranchOptions === 'undefined' ? [] : goalsBranchOptions);

    if (anoSelect && anoSelect.value) currentGoalsAno = parseInt(anoSelect.value, 10);
    if (mesSelect && mesSelect.value) currentGoalsMes = parseInt(mesSelect.value, 10);

    // The table and chart load independently; the annual chart does not depend on the table month.
    if (!tableOnly) renderGoalsChart(currentGoalsAno, filters);
    if (!forceDetails && document.getElementById('goals-details-toggle')?.getAttribute('aria-expanded') !== 'true') {
        loading.classList.add('hidden');
        return;
    }
    loading.classList.remove('hidden');

    tableHead.innerHTML = '';
    tableBody.innerHTML = '';

    try {
        // Fetch Base and Metas
        const [baseRes, metasRes, hierarchyRes] = await Promise.all([
            fetchGoalsQuery('get_metas_base_comparativo_multi', {
                p_ano: currentGoalsAno,
                p_mes: currentGoalsMes,
                p_filiais: filters.filiais || [],
                p_fornecedores: filters.fornecedores || [],
                p_supervisores: filters.supervisores || [],
                p_vendedores: filters.vendedores || [],
                p_categorias: filters.categorias || []
            }, { signal: abortController.signal }),
            fetchGoalsQuery('get_metas_sv', { p_ano: currentGoalsAno, p_mes: currentGoalsMes }, { signal: abortController.signal }),
            fetchGoalsQuery('get_metas_planilha', {p_ano:currentGoalsAno,p_mes:currentGoalsMes}, {signal:abortController.signal})
        ]);

        if (requestId !== goalsViewRequest) return;
        if (baseRes.error) throw baseRes.error;
        if (metasRes.error) throw metasRes.error;
        if (hierarchyRes.error) throw hierarchyRes.error;

        const baseData = baseRes.data;
        filters = DashboardGoals.normalizeGoalsFilters(baseData.effective_filters || filters);
        const allSavedMetas = baseData.scope_version === 2 ? (baseData.metas || []) : (metasRes.data || []);
        const selectedSuppliers = filters.fornecedores || [];
        const posSupported = DashboardGoals.scopedPosCategory(selectedSuppliers) !== null;
        const displayGoalPos = value => posSupported ? value : '—';
        const scopeNotice = document.getElementById('goals-table-scope-notice');
        if (scopeNotice) scopeNotice.textContent = posSupported ? '' :
            'Meta de positivação indisponível para esta combinação. Selecione um grupo de fornecedor ou Todos.';
        if (baseData.scope_version === 2) {
            savedMetas = allSavedMetas;
        } else if (selectedSuppliers.length > 0) {
            const supplierMetaCategories = {
                '1119': ['1119_TODDYNHO', '1119_TODDY', '1119_QUAKER_KEROCOCO'],
                '707': ['707'],
                '708': ['708'],
                '752': ['752'],
                '1119_TODDYNHO': ['1119_TODDYNHO'],
                '1119_TODDY': ['1119_TODDY'],
                '1119_QUAKER_KEROCOCO': ['1119_QUAKER_KEROCOCO'],
                '1119_QUAKER': ['1119_QUAKER_KEROCOCO'],
                '1119_KEROCOCO': ['1119_QUAKER_KEROCOCO']
            };
            const allowedCategories = new Set(
                selectedSuppliers.flatMap(code => supplierMetaCategories[code] || [code])
            );
            savedMetas = allSavedMetas.filter(m => allowedCategories.has(String(m.categoria)));
        } else {
            savedMetas = allSavedMetas;
        }
        goalsData = baseData;
        
        // Populate global maps for import processing
        globalRcaCodeByName.clear();
        globalRcaNameByCode.clear();
        globalSupervisors.clear();

        if (goalsData && goalsData.sellers) {
            goalsData.sellers.forEach(s => {
                if (s.codusur && s.vendedor_nome && !String(s.codusur).startsWith('INAT')) {
                    globalRcaNameByCode.set(String(s.codusur), s.vendedor_nome);
                    globalRcaCodeByName.set(s.vendedor_nome, String(s.codusur));
                }
                if (s.supervisor_nome) globalSupervisors.add(s.supervisor_nome);
            });
        }

        const quarterMonths = baseData.quarterMonths || [];
        if (baseData.scope_version === 2) tableHead.title = 'Metas importadas aplicadas uma única vez; recortes de filial, supervisor e categoria usam a participação no trimestre anterior. Sem ajuste importado, a base trimestral usa o crescimento cadastrado.';
        let sellersData = baseData.sellers || [];

        // Define Column Blocks (Metrics Config)
        const allSvColumns = [
            { id: 'total_elma', label: 'TOTAL ELMA', type: 'standard', isAgg: true, colorClass: 'text-teal-400' },
            { id: '707', label: 'EXTRUSADOS', type: 'standard', colorClass: 'text-slate-300' },
            { id: '708', label: 'NÃO EXTRUSADOS', type: 'standard', colorClass: 'text-slate-300' },
            { id: '752', label: 'TORCIDA', type: 'standard', colorClass: 'text-slate-300' },
            { id: 'tonelada_elma', label: 'KG ELMA', type: 'tonnage', isAgg: true, colorClass: 'text-orange-400' },
            { id: 'mix_salty', label: 'MIX SALTY', type: 'mix', isAgg: true, colorClass: 'text-teal-400' },
            { id: 'total_foods', label: 'TOTAL FOODS', type: 'standard', isAgg: true, colorClass: 'text-yellow-400' },
            { id: '1119_TODDYNHO', label: 'TODDYNHO', type: 'standard', colorClass: 'text-slate-300' },
            { id: '1119_TODDY', label: 'TODDY', type: 'standard', colorClass: 'text-slate-300' },
            { id: '1119_QUAKER_KEROCOCO', label: 'QUAKER / KEROCOCO', type: 'standard', colorClass: 'text-slate-300' },
            { id: 'tonelada_foods', label: 'KG FOODS', type: 'tonnage', isAgg: true, colorClass: 'text-orange-400' },
            { id: 'mix_foods', label: 'MIX FOODS', type: 'mix', isAgg: true, colorClass: 'text-yellow-400' },
            { id: 'geral', label: 'GERAL', type: 'geral', isAgg: true, colorClass: 'text-white' },
        ];

        // Keep only blocks belonging to the selected suppliers.
        const elmaSuppliers = ['707', '708', '752'];
        const foodsSuppliers = ['1119_TODDYNHO', '1119_TODDY', '1119_QUAKER_KEROCOCO'];
        const selectedColumnSuppliers = new Set(selectedSuppliers.map(code =>
            ['1119_QUAKER', '1119_KEROCOCO'].includes(code) ? '1119_QUAKER_KEROCOCO' : code));
        const hasElma = elmaSuppliers.some(code => selectedColumnSuppliers.has(code));
        const hasFoods = foodsSuppliers.some(code => selectedColumnSuppliers.has(code)) || selectedColumnSuppliers.has('1119');
        const svColumns = allSvColumns.filter(col => {
            if (!selectedSuppliers.length) return true;
            if (elmaSuppliers.includes(col.id)) return selectedColumnSuppliers.has(col.id);
            if (foodsSuppliers.includes(col.id)) return selectedColumnSuppliers.has(col.id) || selectedColumnSuppliers.has('1119');
            if (['total_elma', 'tonelada_elma'].includes(col.id)) return hasElma;
            if (['total_foods', 'tonelada_foods'].includes(col.id)) return hasFoods;
            if (col.id === 'mix_salty') return elmaSuppliers.every(code => selectedColumnSuppliers.has(code));
            if (col.id === 'mix_foods') return selectedColumnSuppliers.has('1119') || foodsSuppliers.every(code => selectedColumnSuppliers.has(code));
            return col.id === 'geral';
        });

        const monthsCount = quarterMonths.length;
        let headerHTML = `<thead class="text-[10px] uppercase sticky top-0 z-20 bg-[#0f172a] text-slate-400"><tr><th rowspan="3" class="px-2 py-2 text-center w-16 border-r border-b border-slate-700">CÓD</th><th rowspan="3" class="px-3 py-2 text-left w-48 border-r border-b border-slate-700">VENDEDOR</th>`;
        svColumns.forEach(col => {
            let colspan = 2;
            if (col.type === 'standard') colspan = monthsCount + 1 + 4;
            if (col.type === 'tonnage') colspan = 3; if (col.type === 'mix') colspan = 3; if (col.type === 'geral') colspan = 4;
            headerHTML += `<th colspan="${colspan}" class="px-2 py-2 text-center font-bold border-r border-b border-slate-700 ${col.colorClass}">${col.label}</th>`;
        });
        headerHTML += `</tr><tr>`;
        svColumns.forEach(col => {
            if (col.type === 'standard') headerHTML += `<th colspan="${monthsCount + 1}" class="px-1 py-1 text-center border-r border-slate-700/50 bg-slate-800/50">HISTÓRICO FAT.</th><th colspan="2" class="px-1 py-1 text-center border-r border-slate-700/50 bg-slate-800/50">FATURAMENTO</th><th colspan="2" class="px-1 py-1 text-center border-r border-slate-700 bg-slate-800/50">POSITIVAÇÃO</th>`;
            else if (col.type === 'tonnage') headerHTML += `<th class="px-1 py-1 text-right border-r border-slate-700/50 bg-slate-800/50">MÉDIA TRIM.</th><th colspan="2" class="px-1 py-1 text-center border-r border-slate-700 bg-slate-800/50">META KG</th>`;
            else if (col.type === 'mix') headerHTML += `<th class="px-1 py-1 text-right border-r border-slate-700/50 bg-slate-800/50">MÉDIA TRIM.</th><th colspan="2" class="px-1 py-1 text-center border-r border-slate-700 bg-slate-800/50">META MIX</th>`;
            else if (col.type === 'geral') headerHTML += `<th colspan="2" class="px-1 py-1 text-center border-r border-slate-700/50 bg-slate-800/50">FATURAMENTO</th><th class="px-1 py-1 text-center border-r border-slate-700/50 bg-slate-800/50">KG</th><th class="px-1 py-1 text-center border-r border-slate-700 bg-slate-800/50">POSITIVAÇÃO</th>`;
            else if (col.type === 'pedev') headerHTML += `<th class="px-1 py-1 text-center border-r border-slate-700/50 bg-slate-800/50">META</th>`;
        });
        headerHTML += `</tr><tr>`;
        svColumns.forEach(col => {
            if (col.type === 'standard') {
                quarterMonths.forEach(m => headerHTML += `<th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal w-12">${m.label}</th>`);
                headerHTML += `<th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Média</th><th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Meta</th><th class="px-1 py-1 text-center border-r border-b border-slate-700 text-slate-500 font-normal">Aj.</th><th class="px-1 py-1 text-center border-r border-b border-slate-700 text-slate-500 font-normal">Meta</th><th class="px-1 py-1 text-center border-r border-b border-slate-700 text-slate-500 font-normal">Aj.</th>`;
            } else if (col.type === 'tonnage') headerHTML += `<th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Volume</th><th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Volume</th><th class="px-1 py-1 text-center border-r border-b border-slate-700 text-slate-500 font-normal">Aj.</th>`;
            else if (col.type === 'mix') headerHTML += `<th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Qtd</th><th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Meta</th><th class="px-1 py-1 text-center border-r border-b border-slate-700 text-slate-500 font-normal">Aj.</th>`;
            else if (col.type === 'geral') headerHTML += `<th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Média Trim.</th><th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Meta</th><th class="px-1 py-1 text-right border-r border-b border-slate-700 text-slate-500 font-normal">Meta</th><th class="px-1 py-1 text-center border-r border-b border-slate-700 text-slate-500 font-normal">Meta</th>`;
            else if (col.type === 'pedev') headerHTML += `<th class="px-1 py-1 text-center border-r border-b border-slate-700 text-slate-500 font-normal">Meta</th>`;
        });
        headerHTML += `</tr></thead>`;

        tableHead.innerHTML = headerHTML.replace('<thead class="text-[10px] uppercase sticky top-0 z-20 bg-[#0f172a] text-slate-400">', '').replace('</thead>', '');

        // Group by Supervisor
        const supervisorsMap = new Map();
        sellersData.forEach(seller => {
            const supName = seller.supervisor_nome || 'SEM SUPERVISOR';
            if (!supervisorsMap.has(supName)) {
                supervisorsMap.set(supName, { name: supName, code: seller.supervisor_codigo || '', sellers: [], totals: {} });
            }
            supervisorsMap.get(supName).sellers.push(seller);
        });

        // Initialize Totals structure
        const initTotals = () => {
            const t = {};
            svColumns.forEach(col => {
                t[col.id] = { metaFat: 0, metaVol: 0, metaPos: 0, avgVol: 0, avgMix: 0, metaMix: 0, avgFat: 0, monthlyValues: {} };
                if (col.type === 'standard') {
                    quarterMonths.forEach(m => t[col.id].monthlyValues[m.key] = 0);
                }
            });
            return t;
        };

        const grandTotals = initTotals();
        
        let bodyHTML = '';
        
        // Imported targets already carry the exact filter scope from the server.
        const scopedTargets = baseData.scope_version === 2;
        const allocatedScope = !!baseData.attribution_version || (scopedTargets && ['filiais','fornecedores','supervisores','categorias'].some(key => (filters[key] || []).length > 0));
        const attributionNotice = document.getElementById('goals-attribution-notice');
        if (attributionNotice) attributionNotice.textContent = baseData.attribution_version
            ? DashboardGoals.attributionNotice(baseData.attribution, currentGoalsMes) + ' Para corrigir os valores originais, importe novamente a planilha do mês.' : '';
        const pendingDetails = document.getElementById('goals-attribution-pending');
        const pendingList = document.getElementById('goals-attribution-pending-list');
        const pendingClients = baseData.attribution?.clientes_pendentes || [];
        if (pendingDetails) pendingDetails.classList.toggle('hidden', pendingClients.length === 0);
        if (pendingList) pendingList.textContent = pendingClients.map(row =>
            `Cliente ${row.codcli || 'não identificado'} — carteira original ${row.source_name}: ${row.reason}.`).join('\n');
        const defaultGrowthFactor = scopedTargets ? (baseData.growth == null ? null : 1 + Number(baseData.growth) / 100) : 1.1;
        // Helper to get saved meta
        const getMeta = (sellerCode, cat, metrica, defaultBase) => {
            const normalizeName = value => String(value || '').trim().toUpperCase();
            const sellerName = normalizeName(globalRcaNameByCode.get(String(sellerCode)));
            const saved = savedMetas.find(m => {
                if (m.categoria !== cat || m.metrica !== metrica || m.valor_ajuste == null) return false;
                const matchesCode = m.codusur != null && String(m.codusur) === String(sellerCode);
                const matchesName = sellerName !== '' && normalizeName(m.vendedor_nome) === sellerName;
                return matchesCode || (!m.codusur && matchesName);
            });
            if (saved) return Number.isFinite(Number(saved.valor_ajuste)) ? Number(saved.valor_ajuste) : 0;
            if (scopedTargets) {
                const derivedTotal = (metrica === 'FAT' && ['total_elma','total_foods','pepsico_all'].includes(cat))
                    || (metrica === 'VOL' && cat === 'pepsico_all');
                if (!derivedTotal && savedMetas.some(m => m.metrica === metrica && m.valor_ajuste != null)) return 0;
                if (defaultGrowthFactor == null) return 0;
            }
            return parseFloat(defaultBase || 0);
        };

        const formatCurrency = (val) => val.toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2});

        const sortedSupervisors = Array.from(supervisorsMap.values()).sort((a, b) => a.name.localeCompare(b.name));

        sortedSupervisors.forEach((sup, supIndex) => {
            sup.id = `sup-${supIndex}`;
            sup.totals = initTotals();

            // Sort sellers by Total Elma Faturamento DESC
            sup.sellers.sort((a, b) => b.total_fat_elma - a.total_fat_elma);

            sup.sellers.forEach(seller => {
                // Pre-calculate Seller Metrics
                const sData = {};
                const historicalOnly = String(seller.codusur).startsWith('INAT');
                
                // Helper to map DB fields to our column IDs
                const mapCol = (colId, dbPrefix, isTonnage = false, isMix = false) => {
                    const avgFat = seller[`total_fat_${dbPrefix}`] / 3 || 0;
                    const metaFat = getMeta(seller.codusur, colId, 'FAT', avgFat * (defaultGrowthFactor ?? 0));
                    
                    const avgPos = seller[`sum_pos_${dbPrefix}`] / 3 || 0;
                    const metaPos = getMeta(seller.codusur, colId, 'POS', historicalOnly ? 0 : avgPos);
                    
                    const avgVol = isTonnage ? (seller[`total_vol_${dbPrefix}`] / 3 || 0) : 0;
                    const metaVol = isTonnage ? getMeta(seller.codusur, colId, 'VOL', avgVol * (defaultGrowthFactor ?? 0)) : 0;
                    
                    const avgMix = isMix ? (seller[`sum_mix_${dbPrefix}`] / 3 || 0) : 0;
                    const metaMix = isMix ? getMeta(seller.codusur, colId, 'MIX', avgMix) : 0;

                    const histFat = seller[`history_fat_${dbPrefix}`] || {};

                    return { avgFat, metaFat, avgPos, metaPos: Math.round(metaPos), avgVol, metaVol, avgMix, metaMix: Math.round(metaMix), monthlyValues: histFat };
                };

                sData['total_elma'] = mapCol('total_elma', 'elma');
                sData['707'] = mapCol('707', '707');
                sData['708'] = mapCol('708', '708');
                sData['752'] = mapCol('752', '752');
                sData['tonelada_elma'] = mapCol('tonelada_elma', 'elma', true);
                sData['mix_salty'] = mapCol('mix_salty', 'salty', false, true);
                
                sData['total_foods'] = mapCol('total_foods', 'foods');
                sData['1119_TODDYNHO'] = mapCol('1119_TODDYNHO', 'toddynho');
                sData['1119_TODDY'] = mapCol('1119_TODDY', 'toddy');
                sData['1119_QUAKER_KEROCOCO'] = mapCol('1119_QUAKER_KEROCOCO', 'quaker_kerococo');
                sData['tonelada_foods'] = mapCol('tonelada_foods', 'foods', true);
                sData['mix_foods'] = mapCol('mix_foods', 'foods', false, true);
                
                // Imported revenue is stored by category, so totals must use those values.
                sData['total_elma'].metaFat = elmaSuppliers
                    .filter(code => !selectedSuppliers.length || selectedColumnSuppliers.has(code))
                    .reduce((total, code) => total + sData[code].metaFat, 0);
                sData['total_foods'].metaFat = foodsSuppliers
                    .filter(code => !selectedSuppliers.length || selectedColumnSuppliers.has(code) || selectedColumnSuppliers.has('1119'))
                    .reduce((total, code) => total + sData[code].metaFat, 0);

                sData['geral'] = mapCol('geral', 'geral');
                // Calculate Geral correctly by summing Elma and Foods metas
                sData['geral'].metaFat = sData['total_elma'].metaFat + sData['total_foods'].metaFat;
                sData['geral'].metaVol = sData['tonelada_elma'].metaVol + sData['tonelada_foods'].metaVol;
                if (!selectedSuppliers.length) {
                    sData['total_elma'].metaFat = getMeta(seller.codusur, 'total_elma', 'FAT', sData['total_elma'].metaFat);
                    sData['total_foods'].metaFat = getMeta(seller.codusur, 'total_foods', 'FAT', sData['total_foods'].metaFat);
                    sData['geral'].metaFat = getMeta(seller.codusur, 'pepsico_all', 'FAT', sData['total_elma'].metaFat + sData['total_foods'].metaFat);
                    sData['geral'].metaVol = getMeta(seller.codusur, 'pepsico_all', 'VOL', sData['geral'].metaVol);
                }
                sData['geral'].metaPos = Math.round(getMeta(seller.codusur, 'pepsico_all', 'POS', historicalOnly ? 0 : sData['geral'].avgPos));
                DashboardGoals.applyScopedSupplierTotals(sData, [], selectedSuppliers);



                seller.calculatedData = sData;

                // Add to Supervisor Totals
                svColumns.forEach(col => {
                    const cData = sData[col.id];
                    if(cData) {
                        sup.totals[col.id].metaFat += cData.metaFat || 0;
                        sup.totals[col.id].metaVol += cData.metaVol || 0;
                        sup.totals[col.id].metaPos += cData.metaPos || 0;
                        sup.totals[col.id].avgFat += cData.avgFat || 0;
                        sup.totals[col.id].avgVol += cData.avgVol || 0;
                        sup.totals[col.id].avgMix += cData.avgMix || 0;
                        sup.totals[col.id].metaMix += cData.metaMix || 0;
                        if (col.type === 'standard') {
                            quarterMonths.forEach(m => sup.totals[col.id].monthlyValues[m.key] += (cData.monthlyValues[m.key] || 0));
                        }
                    }
                });

                bodyHTML += `<tr class="hover:bg-slate-800 border-b border-slate-800 text-slate-300">
                    <td class="px-2 py-1 text-center text-slate-400 font-mono bg-slate-900 border-r border-slate-700 sticky left-0 z-10">${seller.codusur}</td>
                    <td class="px-2 py-1 text-left font-medium truncate max-w-[200px] border-r border-slate-700" title="${seller.vendedor_nome}">${seller.vendedor_nome}</td>`;
                
                svColumns.forEach(col => {
                    const d = sData[col.id] || { metaFat: 0, metaVol: 0, metaPos: 0, avgVol: 0, avgMix: 0, metaMix: 0, avgFat: 0, monthlyValues: {} };
                    if (col.type === 'standard') {
                        const isFatEditable = !col.isAgg;
                        const isPosEditable = (col.id === 'total_elma' || col.id === 'total_foods');

                        const fatInputClass = isFatEditable ? 'text-yellow-300' : 'text-slate-400 font-bold opacity-70';
                        const fatReadonlyAttr = isFatEditable && !historicalOnly && !allocatedScope ? '' : 'readonly disabled';
                        const fatCellBg = isFatEditable ? 'bg-[#1e293b]' : 'bg-[#151c36]';

                        const posInputClass = isPosEditable ? 'text-yellow-300' : 'text-slate-400 font-bold opacity-70';
                        const posReadonlyAttr = isPosEditable && posSupported && !historicalOnly && !allocatedScope ? '' : 'readonly disabled';
                        const posCellBg = isPosEditable ? 'bg-[#1e293b]' : 'bg-[#151c36]';

                        quarterMonths.forEach(m => bodyHTML += `<td class="px-1 py-1 text-right text-slate-400 border-r border-slate-700/50 text-[10px] bg-blue-900/5">${formatCurrency(d.monthlyValues[m.key] || 0)}</td>`);
                        bodyHTML += `<td class="px-1 py-1 text-right text-slate-300 border-r border-slate-700/50 bg-blue-900/10 font-medium">${formatCurrency(d.avgFat)}</td><td class="px-1 py-1 text-right ${col.colorClass} border-r border-slate-700/50 text-xs font-mono">${formatCurrency(d.metaFat)}</td><td class="px-1 py-1 ${fatCellBg} border-r border-slate-700/50"><input type="text" value="${formatCurrency(d.metaFat)}" class="goals-sv-input bg-transparent text-right w-full outline-none ${fatInputClass} text-xs font-mono" ${fatReadonlyAttr} data-seller="${seller.codusur}" data-cat="${col.id}" data-metrica="FAT"></td><td class="px-1 py-1 text-center text-slate-300 border-r border-slate-700/50">${displayGoalPos(d.metaPos)}</td><td class="px-1 py-1 ${posCellBg} border-r border-slate-700/50"><input type="text" value="${displayGoalPos(d.metaPos)}" class="goals-sv-input bg-transparent text-center w-full outline-none ${posInputClass} text-xs font-mono" ${posReadonlyAttr} data-seller="${seller.codusur}" data-cat="${col.id}" data-metrica="POS"></td>`;
                    } else if (col.type === 'tonnage') {
                        bodyHTML += `<td class="px-1 py-1 text-right text-slate-300 border-r border-slate-700/50 font-mono text-xs">${formatCurrency(d.avgVol)} Kg</td><td class="px-1 py-1 text-right text-slate-300 border-r border-slate-700/50 font-bold font-mono text-xs">${formatCurrency(d.metaVol)} Kg</td><td class="px-1 py-1 bg-[#1e293b] border-r border-slate-700/50"><input type="text" value="${formatCurrency(d.metaVol)}" class="goals-sv-input bg-transparent text-right w-full outline-none text-yellow-300 text-xs font-mono" data-seller="${seller.codusur}" data-cat="${col.id}" data-metrica="VOL" ${allocatedScope || historicalOnly ? 'readonly disabled title="Meta atribuída à carteira atual. Para corrigir a origem, importe novamente a planilha do mês."' : ''}></td>`;
                    } else if (col.type === 'mix') {
                        bodyHTML += `<td class="px-1 py-1 text-right text-slate-300 border-r border-slate-700/50">${d.avgMix.toLocaleString('pt-BR', {minimumFractionDigits: 1, maximumFractionDigits: 1})}</td><td class="px-1 py-1 text-right text-slate-300 border-r border-slate-700/50 font-bold">${d.metaMix}</td><td class="px-1 py-1 bg-[#1e293b] border-r border-slate-700/50"><input type="text" value="${d.metaMix}" class="goals-sv-input bg-transparent text-right w-full outline-none text-yellow-300 text-xs font-mono" data-seller="${seller.codusur}" data-cat="${col.id}" data-metrica="MIX" ${allocatedScope || historicalOnly ? 'readonly disabled title="Meta atribuída à carteira atual. Para corrigir a origem, importe novamente a planilha do mês."' : ''}></td>`;
                    } else if (col.type === 'geral') {
                        bodyHTML += `<td class="px-1 py-1 text-right text-slate-400 border-r border-slate-700/50 font-mono text-xs">${formatCurrency(d.avgFat)}</td><td class="px-1 py-1 text-right text-white font-bold border-r border-slate-700/50 font-mono text-xs goals-sv-text">${formatCurrency(d.metaFat)}</td><td class="px-1 py-1 text-right text-white font-bold border-r border-slate-700/50 font-mono text-xs goals-sv-text">${formatCurrency(d.metaVol)} Kg</td><td class="px-1 py-1 text-center text-yellow-300 font-bold border-r border-slate-700/50 font-mono text-xs goals-sv-text">${displayGoalPos(d.metaPos)}</td>`;
                    } else if (col.type === 'pedev') {
                        bodyHTML += `<td class="px-1 py-1 text-center text-pink-400 font-bold border-r border-slate-700/50 font-mono text-xs goals-sv-text">${displayGoalPos(d.metaPos)}</td>`;
                    }
                });
                bodyHTML += `</tr>`;
            });

            if (!(filters.filiais?.length || filters.vendedores?.length || filters.categorias?.length)) {
                if (!selectedSuppliers.length) DashboardGoals.applyOfficialTotals(sup.totals, hierarchyRes.data, 'supervisor', sup.code);
                else DashboardGoals.applyScopedSupplierTotals(sup.totals,
                    (Array.isArray(hierarchyRes.data) ? hierarchyRes.data : []).filter(r => r.nivel === 'supervisor' && String(r.codigo_entidade) === String(sup.code)),
                    selectedSuppliers);
            }
            // Add Supervisor to Grand Totals
            svColumns.forEach(col => {
                grandTotals[col.id].metaFat += sup.totals[col.id].metaFat;
                grandTotals[col.id].metaVol += sup.totals[col.id].metaVol;
                grandTotals[col.id].metaPos += sup.totals[col.id].metaPos;
                grandTotals[col.id].avgVol += sup.totals[col.id].avgVol;
                grandTotals[col.id].avgMix += sup.totals[col.id].avgMix;
                grandTotals[col.id].metaMix += sup.totals[col.id].metaMix;
                grandTotals[col.id].avgFat += sup.totals[col.id].avgFat;
                if (col.type === 'standard') {
                    quarterMonths.forEach(m => grandTotals[col.id].monthlyValues[m.key] += sup.totals[col.id].monthlyValues[m.key]);
                }
            });

            // Supervisor Total Row
            bodyHTML += `<tr class="bg-slate-800 font-bold border-b border-slate-600">
                <td class="px-2 py-2 text-center text-slate-400 font-mono border-r border-slate-700 bg-slate-800 sticky left-0 z-10">${sup.code}</td>
                <td class="px-2 py-2 text-left text-white uppercase tracking-wider border-r border-slate-700">${sup.name}</td>`;
            svColumns.forEach(col => {
                const d = sup.totals[col.id]; const color = col.id.includes('total') || col.type === 'tonnage' || col.type === 'mix' ? 'text-white' : 'text-slate-300';
                if (col.type === 'standard') {
                    quarterMonths.forEach(m => bodyHTML += `<td class="px-1 py-1 text-right text-slate-400 border-r border-slate-700 text-[10px] bg-blue-900/5">${formatCurrency(d.monthlyValues[m.key])}</td>`);
                    bodyHTML += `<td class="px-1 py-1 text-right text-slate-300 border-r border-slate-700 bg-blue-900/10 font-medium">${formatCurrency(d.avgFat)}</td><td class="px-1 py-1 text-right ${color} border-r border-slate-700">${formatCurrency(d.metaFat)}</td><td class="px-1 py-1 text-right text-yellow-500/70 border-r border-slate-700">${formatCurrency(d.metaFat)}</td><td class="px-1 py-1 text-center ${color} border-r border-slate-700">${displayGoalPos(d.metaPos)}</td><td class="px-1 py-1 text-center text-yellow-500/70 border-r border-slate-700">${displayGoalPos(d.metaPos)}</td>`;
                } else if (col.type === 'tonnage') bodyHTML += `<td class="px-1 py-1 text-right text-slate-300 border-r border-slate-700">${formatCurrency(d.avgVol)} Kg</td><td class="px-1 py-1 text-right ${color} border-r border-slate-700">${formatCurrency(d.metaVol)} Kg</td><td class="px-1 py-1 text-right text-yellow-500/70 border-r border-slate-700">${formatCurrency(d.metaVol)} Kg</td>`;
                else if (col.type === 'mix') bodyHTML += `<td class="px-1 py-1 text-right text-slate-300 border-r border-slate-700">${d.avgMix.toLocaleString('pt-BR', {minimumFractionDigits: 1, maximumFractionDigits: 1})}</td><td class="px-1 py-1 text-right ${color} border-r border-slate-700">${d.metaMix}</td><td class="px-1 py-1 text-right text-yellow-500/70 border-r border-slate-700">${d.metaMix}</td>`;
                else if (col.type === 'geral') bodyHTML += `<td class="px-1 py-1 text-right text-slate-400 border-r border-slate-700">${formatCurrency(d.avgFat)}</td><td class="px-1 py-1 text-right text-white border-r border-slate-700">${formatCurrency(d.metaFat)}</td><td class="px-1 py-1 text-right text-white border-r border-slate-700">${formatCurrency(d.metaVol)} Kg</td><td class="px-1 py-1 text-center text-white border-r border-slate-700">${displayGoalPos(d.metaPos)}</td>`;
                else if (col.type === 'pedev') bodyHTML += `<td class="px-1 py-1 text-center text-pink-400 border-r border-slate-700">${sup.totals['pedev'].metaPos}</td>`;
            });
            bodyHTML += `</tr>`;
        });

        if (!Object.values(filters).some(values => Array.isArray(values) && values.length)) {
            DashboardGoals.applyOfficialTotals(grandTotals, hierarchyRes.data, 'empresa');
        }
        // The imported chart and scoped GV read the same official rows at the same level.
        DashboardGoals.applyScopedSupplierTotals(grandTotals, baseData.scoped_official || [], selectedSuppliers);
        // Grand Total
        bodyHTML += `<tr class="bg-[#0f172a] font-bold text-white border-t-2 border-slate-500 sticky bottom-0 z-20">
            <td class="px-2 py-3 text-center uppercase tracking-wider border-r border-slate-700 sticky left-0 z-10 bg-[#0f172a]">GV</td>
            <td class="px-2 py-3 text-left uppercase tracking-wider border-r border-slate-700">Geral PRIME</td>`;
        svColumns.forEach(col => {
            const d = grandTotals[col.id];
            if (col.type === 'standard') {
                quarterMonths.forEach(m => bodyHTML += `<td class="px-1 py-2 text-right text-slate-400 border-r border-slate-700 text-[10px] bg-blue-900/5">${formatCurrency(d.monthlyValues[m.key])}</td>`);
                bodyHTML += `<td class="px-1 py-2 text-right text-teal-400 border-r border-slate-700 bg-blue-900/10">${formatCurrency(d.avgFat)}</td><td class="px-1 py-2 text-right text-teal-400 border-r border-slate-700">${formatCurrency(d.metaFat)}</td><td class="px-1 py-2 text-right text-teal-600/70 border-r border-slate-700">${formatCurrency(d.metaFat)}</td><td class="px-1 py-2 text-center text-purple-400 border-r border-slate-700">${displayGoalPos(d.metaPos)}</td><td class="px-1 py-2 text-center text-purple-600/70 border-r border-slate-700">${displayGoalPos(d.metaPos)}</td>`;
            } else if (col.type === 'tonnage') bodyHTML += `<td class="px-1 py-2 text-right text-slate-400 border-r border-slate-700">${formatCurrency(d.avgVol)}</td><td class="px-1 py-2 text-right text-orange-400 border-r border-slate-700">${formatCurrency(d.metaVol)}</td><td class="px-1 py-2 text-right text-orange-600/70 border-r border-slate-700">${formatCurrency(d.metaVol)}</td>`;
            else if (col.type === 'mix') bodyHTML += `<td class="px-1 py-2 text-right text-slate-400 border-r border-slate-700">${d.avgMix.toLocaleString('pt-BR', {minimumFractionDigits: 1, maximumFractionDigits: 1})}</td><td class="px-1 py-2 text-right text-cyan-400 border-r border-slate-700">${d.metaMix}</td><td class="px-1 py-2 text-right text-cyan-600/70 border-r border-slate-700">${d.metaMix}</td>`;
            else if (col.type === 'geral') bodyHTML += `<td class="px-1 py-2 text-right text-slate-500 border-r border-slate-700">${formatCurrency(d.avgFat)}</td><td class="px-1 py-2 text-right text-white border-r border-slate-700">${formatCurrency(d.metaFat)}</td><td class="px-1 py-2 text-right text-white border-r border-slate-700">${formatCurrency(d.metaVol)}</td><td class="px-1 py-2 text-center text-white border-r border-slate-700">${displayGoalPos(d.metaPos)}</td>`;
            else if (col.type === 'pedev') bodyHTML += `<td class="px-1 py-2 text-center text-pink-400 border-r border-slate-700">${grandTotals['pedev'].metaPos}</td>`;
        });
        bodyHTML += `</tr>`;
        
        tableBody.innerHTML = bodyHTML;

        // Wire inputs for auto-save
        document.querySelectorAll('.goals-sv-input').forEach(input => {
            input.addEventListener('change', async (e) => {
                const target = e.target;
                if (allocatedScope || target.disabled || target.readOnly) return;
                const valStr = target.value;
                const valNum = parseFloat(valStr.replace(/\./g, '').replace(',', '.'));
                
                if (isNaN(valNum)) return;
                
                const codusur = target.dataset.seller;
                const vendedorNome = globalRcaNameByCode.get(String(codusur)) || codusur;
                const categoria = target.dataset.cat;
                const metrica = target.dataset.metrica;
                const ano = currentGoalsAno;
                const mes = currentGoalsMes;

                try {
                    // Update in DB
                    const { error } = await supabase.rpc('upsert_metas', {
                        p_metas_json: [{ano, mes, codusur, vendedor_nome:vendedorNome, categoria, metrica, valor_ajuste:valNum}]
                    });
                    if (error) throw error;
                    
                    clearGoalsQueryCache();
                    // Re-render to update totals
                    renderGoalsView();
                } catch(err) {
                    console.error("Failed to save goal adjustment", err);
                    alert("Erro ao salvar o ajuste da meta.");
                }
            });
        });

    } catch(err) {
        if (requestId !== goalsViewRequest) return;
        console.error("Error loading goals view:", err);
        tableBody.innerHTML = `<tr><td colspan="40" class="text-center py-10 text-red-400">Erro ao carregar os dados das metas.</td></tr>`;
    } finally {
        if (requestId === goalsViewRequest) loading.classList.add('hidden');
    }
}


async function renderGoalsChart(ano, filters = window.goalsMultiFilters || {}) {
    goalsChartAbortController?.abort();
    const abortController = new AbortController();
    goalsChartAbortController = abortController;
    const requestId = ++goalsChartRequest;
    filters = DashboardGoals.normalizeGoalsFilters(filters, goalsBranchOptions);
    const canvas = document.getElementById('goals-annual-chart');
    const loading = document.getElementById('goals-chart-loading');
    if(!canvas) return;

    if(loading) loading.classList.remove('hidden');

    try {
        let refLastSalesDate = null;
        try {
            if (typeof lastSalesDate !== 'undefined') refLastSalesDate = lastSalesDate;
            else if (window.lastSalesDate) refLastSalesDate = window.lastSalesDate;
        } catch(e) {}
        
        if (!refLastSalesDate) {
            if (typeof fetchLastSalesDate === 'function') {
                refLastSalesDate = await fetchLastSalesDate();
            } else if (typeof window.fetchLastSalesDate === 'function') {
                refLastSalesDate = await window.fetchLastSalesDate();
            }
        }
        if (requestId !== goalsChartRequest) return;
        const { currentYear, currentMonth } = typeof getDefaultFilterDates === 'function' ? getDefaultFilterDates(refLastSalesDate) : {currentYear: new Date().getFullYear(), currentMonth: new Date().getMonth() + 1};
        const refMonth = parseInt(ano) === currentYear ? currentMonth : (parseInt(ano) < currentYear ? 12 : 0);

        const { data, error } = await fetchGoalsQuery('get_metas_anuais_chart_multi', {
            p_ano: ano,
            p_mes_atual: refMonth,
            p_filiais: filters.filiais || [],
            p_fornecedores: filters.fornecedores || [],
            p_supervisores: filters.supervisores || [],
            p_vendedores: filters.vendedores || [],
            p_categorias: filters.categorias || []
        }, { signal: abortController.signal });

        if (requestId !== goalsChartRequest) return;
        if (error) throw error;

        let resData = data || {};
        let chartData = resData.chart_data || [];
        
        // Ensure 12 months
        if (chartData.length === 0) {
            for(let i=1; i<=12; i++) chartData.push({mes: i});
        }

        // Fill KPIs
        const kpiAnt = document.getElementById('goals-kpi-ant');
        const kpiAtual = document.getElementById('goals-kpi-atual');
        const kpiMeta = document.getElementById('goals-kpi-meta-estimada');
        const inputGrowth = document.getElementById('goals-growth-input');
        
        // Retain input state if user is typing, otherwise update from DB
        if (inputGrowth && !inputGrowth.dataset.dirty) {
            inputGrowth.value = resData.percentual_crescimento !== null && resData.percentual_crescimento !== undefined ? resData.percentual_crescimento : '';
        }

        const activeMetric = document.querySelector('.goals-metric-btn.active').dataset.metric;
        const hidePosTargets = activeMetric === 'pos' && (resData.pos_target_supported === false ||
            DashboardGoals.scopedPosCategory(filters.fornecedores) === null);
        const scopeNotice = document.getElementById('goals-chart-scope-notice');
        if (scopeNotice) scopeNotice.textContent = hidePosTargets ?
            'Meta de positivação indisponível para esta combinação. Selecione um grupo de fornecedor ou Todos.' : '';
        if (kpiMeta) {
            kpiMeta.title = ['pos', 'salty', 'foods'].includes(activeMetric)
                ? 'Meta anual de clientes únicos. As barras usam metas mensais; o mesmo cliente pode participar de vários meses.'
                : 'Meta anual calculada sobre o realizado do ano anterior.';
        }

        let isFatVol = true; // activeMetric === 'fat' || activeMetric === 'vol'; // all metrics now support goals KPI bar
        const growthKpis = document.getElementById('goals-growth-kpis');
        
        if (growthKpis) {
            growthKpis.style.display = isFatVol ? 'grid' : 'none';
        }

        if (activeMetric === 'fat') {
            if(kpiAnt) kpiAnt.textContent = formatCurrency(resData.kpi_total_anterior_fat || 0);
            if(kpiAtual) kpiAtual.textContent = formatCurrency(resData.kpi_total_atual_fat || 0);
            if (resData.percentual_crescimento !== null && resData.percentual_crescimento !== undefined && kpiMeta) {
                const estimada = (resData.kpi_total_anterior_fat || 0) * (1 + (resData.percentual_crescimento / 100));
                kpiMeta.textContent = `Meta Estimada: ${formatCurrency(estimada)}`;
                kpiMeta.style.display = 'block';
            } else {
                if(kpiMeta) kpiMeta.style.display = 'none';
            }
        } else if (activeMetric === 'vol') {
            if(kpiAnt) kpiAnt.textContent = formatTons(resData.kpi_total_anterior_vol || 0);
            if(kpiAtual) kpiAtual.textContent = formatTons(resData.kpi_total_atual_vol || 0);
            if (resData.percentual_crescimento !== null && resData.percentual_crescimento !== undefined && kpiMeta) {
                const estimada = (resData.kpi_total_anterior_vol || 0) * (1 + (resData.percentual_crescimento / 100));
                kpiMeta.textContent = `Meta Estimada: ${formatTons(estimada)}`;
                kpiMeta.style.display = 'block';
            } else {
                if(kpiMeta) kpiMeta.style.display = 'none';
            }
        } else if (activeMetric === 'pos') {
            if(kpiAnt) kpiAnt.textContent = Math.round(resData.kpi_total_anterior_pos || 0).toString();
            if(kpiAtual) kpiAtual.textContent = Math.round(resData.kpi_total_atual_pos || 0).toString();
            if (!hidePosTargets && resData.percentual_crescimento !== null && resData.percentual_crescimento !== undefined && kpiMeta) {
                const estimada = (resData.kpi_total_anterior_pos || 0) * (1 + (resData.percentual_crescimento / 100));
                kpiMeta.textContent = `Meta anual (clientes únicos): ${formatInteger(Math.round(estimada))}`;
                kpiMeta.style.display = 'block';
            } else {
                if(kpiMeta) kpiMeta.style.display = 'none';
            }
        } else if (activeMetric === 'salty') {
            if(kpiAnt) kpiAnt.textContent = Math.round(resData.kpi_total_anterior_salty || 0).toString();
            if(kpiAtual) kpiAtual.textContent = Math.round(resData.kpi_total_atual_salty || 0).toString();
            if (resData.percentual_crescimento !== null && resData.percentual_crescimento !== undefined && kpiMeta) {
                const estimada = (resData.kpi_total_anterior_salty || 0) * (1 + (resData.percentual_crescimento / 100));
                kpiMeta.textContent = `Meta anual (clientes únicos): ${formatInteger(Math.round(estimada))}`;
                kpiMeta.style.display = 'block';
            } else {
                if(kpiMeta) kpiMeta.style.display = 'none';
            }
        } else if (activeMetric === 'foods') {
            if(kpiAnt) kpiAnt.textContent = Math.round(resData.kpi_total_anterior_foods || 0).toString();
            if(kpiAtual) kpiAtual.textContent = Math.round(resData.kpi_total_atual_foods || 0).toString();
            if (resData.percentual_crescimento !== null && resData.percentual_crescimento !== undefined && kpiMeta) {
                const estimada = (resData.kpi_total_anterior_foods || 0) * (1 + (resData.percentual_crescimento / 100));
                kpiMeta.textContent = `Meta anual (clientes únicos): ${formatInteger(Math.round(estimada))}`;
                kpiMeta.style.display = 'block';
            } else {
                if(kpiMeta) kpiMeta.style.display = 'none';
            }
        } else {
            if(kpiAnt) kpiAnt.textContent = '--';
            if(kpiAtual) kpiAtual.textContent = '--';
            if(kpiMeta) kpiMeta.style.display = 'none';
        }

        
        const monthNamesMap = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
        const labels = chartData.map(d => monthNamesMap[d.mes - 1]);

        
        let dataMeta = [];
        let dataMetaFixa = [];
        let dataReal = [];
        let dataRealAnt = [];
        let formatVal = null;

        chartData.forEach(d => {
            if (activeMetric === 'fat') {
                dataReal.push(d.kpi_realizado_atual_fat || 0);
                dataMeta.push(d.kpi_meta_estimada_fat || 0);
                dataMetaFixa.push(d.kpi_meta_fixa_fat ?? null);
                dataRealAnt.push(d.kpi_realizado_anterior_fat || 0);
                formatVal = formatCurrency;
            } else if (activeMetric === 'vol') {
                dataReal.push(d.kpi_realizado_atual_vol || 0);
                dataMeta.push(d.kpi_meta_estimada_vol || 0);
                dataMetaFixa.push(d.kpi_meta_fixa_vol ?? null);
                dataRealAnt.push(d.kpi_realizado_anterior_vol || 0);
                formatVal = formatTons;
            } else if (activeMetric === 'pos') {
                dataReal.push(Math.round(d.kpi_realizado_atual_pos || 0));
                dataMeta.push(hidePosTargets || d.kpi_meta_estimada_pos == null ? null : Math.round(d.kpi_meta_estimada_pos));
                dataMetaFixa.push(hidePosTargets || d.kpi_meta_fixa_pos == null ? null : Math.round(d.kpi_meta_fixa_pos));
                dataRealAnt.push(Math.round(d.kpi_realizado_anterior_pos || 0));
                formatVal = function(v) { return formatInteger(v); };
            } else if (activeMetric === 'salty') {
                dataReal.push(Math.round(d.kpi_realizado_atual_salty || 0));
                dataMeta.push(Math.round(d.kpi_meta_estimada_salty || 0));
                dataMetaFixa.push(d.kpi_meta_fixa_salty == null ? null : Math.round(d.kpi_meta_fixa_salty));
                dataRealAnt.push(Math.round(d.kpi_realizado_anterior_salty || 0));
                formatVal = function(v) { return formatInteger(v); };
            } else if (activeMetric === 'foods') {
                dataReal.push(Math.round(d.kpi_realizado_atual_foods || 0));
                dataMeta.push(Math.round(d.kpi_meta_estimada_foods || 0));
                dataMetaFixa.push(d.kpi_meta_fixa_foods == null ? null : Math.round(d.kpi_meta_fixa_foods));
                dataRealAnt.push(Math.round(d.kpi_realizado_anterior_foods || 0));
                formatVal = function(v) { return formatInteger(v); };
            }
        });

        const prevYear = parseInt(ano) - 1;
        const currentYearNum = parseInt(ano);

        const fixedLegend = document.getElementById('goals-chart-legend');
        if (fixedLegend) {
            const legendItems = [
                { label: `Ano ${prevYear}`, background: 'rgba(100, 136, 179, 0.65)', border: '#6488B3' },
                { label: `Ano ${currentYearNum}`, background: 'rgba(233, 67, 86, 0.8)', border: '#E94356' },
                { label: 'Meta Fixa', background: 'rgba(141, 228, 225, 0.55)', border: '#8DE4E1' },
                { label: 'Meta Estimada', background: 'rgba(195, 169, 245, 0.5)', border: '#C3A9F5' }
            ];

            fixedLegend.innerHTML = legendItems.filter(item => !hidePosTargets || !item.label.startsWith('Meta')).map(item => `
                <span class="inline-flex items-center gap-2 whitespace-nowrap">
                    <span style="display:inline-block;width:32px;height:10px;border-radius:2px;background:${item.background};border:1px solid ${item.border};"></span>
                    <span>${item.label}</span>
                </span>
            `).join('');
        }

        const datasets = [
            {
                label: `Ano ${prevYear}`,
                data: dataRealAnt,
                backgroundColor: 'rgba(100, 136, 179, 0.65)', // prior year
                borderColor: '#6488B3',
                borderWidth: 1,
                borderRadius: 4,
                categoryPercentage: 0.78,
                barPercentage: 0.90,
                maxBarThickness: 28,
                datalabels: {
                    display: true,
                    align: 'end',
                    anchor: 'end',
                    color: '#94a3b8',
                    font: { size: 10, weight: 'bold' },
                    formatter: function(value) {
                        return value > 0 ? formatCompact(value) : '';
                    }
                }
            },
            {
                label: `Ano ${currentYearNum}`,
                data: dataReal,
                backgroundColor: 'rgba(233, 67, 86, 0.8)', // current year
                borderColor: '#E94356',
                borderWidth: 1,
                borderRadius: 4,
                categoryPercentage: 0.78,
                barPercentage: 0.90,
                maxBarThickness: 28,
                datalabels: {
                    display: true,
                    align: 'end',
                    anchor: 'end',
                    color: 'rgb(59, 130, 246)',
                    font: { size: 10, weight: 'bold' },
                    formatter: function(value) {
                        return value > 0 ? formatCompact(value) : '';
                    }
                }
            },
            {
                label: 'Meta Fixa',
                data: dataMetaFixa,
                backgroundColor: 'rgba(141, 228, 225, 0.55)', // fixed target
                borderColor: '#8DE4E1',
                borderWidth: 1,
                borderRadius: 4,
                categoryPercentage: 0.78,
                barPercentage: 0.90,
                maxBarThickness: 28,
                datalabels: {
                    display: function(context) {
                        const value = context.dataset.data[context.dataIndex];
                        return value !== null && value !== undefined && value > 0;
                    },
                    align: 'end',
                    anchor: 'end',
                    color: '#c084fc',
                    font: { size: 10, weight: 'bold' },
                    formatter: function(value) {
                        return value > 0 ? formatCompact(value) : '';
                    }
                }
            },
            {
                label: 'Meta Estimada',
                data: dataMeta,
                backgroundColor: 'rgba(195, 169, 245, 0.5)', // estimated target
                borderColor: '#C3A9F5',
                borderWidth: 1,
                borderDash: [5, 5],
                borderRadius: 4,
                categoryPercentage: 0.78,
                barPercentage: 0.90,
                maxBarThickness: 28,
                datalabels: {
                    display: true,
                    align: 'end',
                    anchor: 'end',
                    color: '#eab308',
                    font: { size: 10, weight: 'bold' },
                    formatter: function(value) {
                        return value > 0 ? formatCompact(value) : '';
                    }
                }
            }
        ];
        if (goalsChartInstance) {
            goalsChartInstance.destroy();
        }

        goalsChartInstance = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: hidePosTargets ? datasets.filter(dataset => !dataset.label.startsWith('Meta')) : datasets
            },
            plugins: [ChartDataLabels],
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: false
                    },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                let label = context.dataset.label || '';
                                if (label) {
                                    label += ': ';
                                }
                                if (context.parsed.y !== null && formatVal) {
                                    label += formatVal(context.parsed.y);
                                }
                                return label;
                            }
                        }
                    },
                    datalabels: {
                        display: false // default false
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        grace: '15%',
                        grid: {
                            color: 'rgba(51, 65, 85, 0.5)' // slate-700
                        },
                        ticks: {
                            color: '#94a3b8',
                            callback: function(value) {
                                if (activeMetric === 'fat') return formatCurrency(value);
                                if (activeMetric === 'vol') return formatTons(value);
                                return formatInteger(value);
                            }
                        }
                    },
                    x: {
                        grid: { display: false },
                        offset: true,
                        ticks: {
                            color: '#94a3b8',
                            padding: 8,
                            maxRotation: 0,
                            minRotation: 0
                        }
                    }
                }
            }
        });

    } catch (error) {
        if (requestId !== goalsChartRequest) return;
        console.error('Error fetching chart data:', error);
    } finally {
        if(loading && requestId === goalsChartRequest) loading.classList.add('hidden');
    }
}

// Setup Goals Filters
async function setupGoalsFilters() {
    const anoSelect = document.getElementById('goals-filter-ano');
    const mesSelect = document.getElementById('goals-filter-mes');
    const impAno = document.getElementById('import-goals-ano');
    const impMes = document.getElementById('import-goals-mes');
    if (!anoSelect || !mesSelect) return;

    const multi = window.goalsMultiFilters || (window.goalsMultiFilters = {
        filiais: [], fornecedores: [], supervisores: [], vendedores: [], categorias: []
    });

    const controls = {
        filial: {
            btn: document.getElementById('goals-filter-filial-btn'),
            dropdown: document.getElementById('goals-filter-filial-dropdown'),
            selected: multi.filiais,
            allLabel: 'Todas'
        },
        fornecedor: {
            btn: document.getElementById('goals-filter-fornecedor-btn'),
            dropdown: document.getElementById('goals-filter-fornecedor-dropdown'),
            selected: multi.fornecedores,
            allLabel: 'Todos',
            isObject: true
        },
        supervisor: {
            btn: document.getElementById('goals-filter-supervisor-btn'),
            dropdown: document.getElementById('goals-filter-supervisor-dropdown'),
            selected: multi.supervisores,
            allLabel: 'Todos'
        },
        vendedor: {
            btn: document.getElementById('goals-filter-vendedor-btn'),
            dropdown: document.getElementById('goals-filter-vendedor-dropdown'),
            selected: multi.vendedores,
            allLabel: 'Todos'
        },
        categoria: {
            btn: document.getElementById('goals-filter-categoria-btn'),
            dropdown: document.getElementById('goals-filter-categoria-dropdown'),
            selected: multi.categorias,
            allLabel: 'Todas'
        }
    };

    let refLastSalesDate = null;
    try {
        if (typeof lastSalesDate !== 'undefined') refLastSalesDate = lastSalesDate;
        else if (window.lastSalesDate) refLastSalesDate = window.lastSalesDate;
    } catch (e) {}

    if (!refLastSalesDate) {
        if (typeof fetchLastSalesDate === 'function') refLastSalesDate = await fetchLastSalesDate();
        else if (typeof window.fetchLastSalesDate === 'function') refLastSalesDate = await window.fetchLastSalesDate();
    }

    const defaultDates = typeof getDefaultFilterDates === 'function'
        ? getDefaultFilterDates(refLastSalesDate)
        : { currentYear: String(new Date().getFullYear()), currentMonth: String(new Date().getMonth() + 1) };

    const currentYear = parseInt(defaultDates.currentYear, 10) || new Date().getFullYear();
    const currentMonth = parseInt(defaultDates.currentMonth, 10) || (new Date().getMonth() + 1);

    const preserveSelect = (select, html, fallback) => {
        const previous = select.value;
        select.innerHTML = html;
        if (Array.from(select.options).some(o => String(o.value) === String(previous))) select.value = previous;
        else select.value = String(fallback);
    };

    const { data: initialData, error: initialError } = await supabase.rpc('get_dashboard_filters', {
        p_filial: [], p_cidade: [], p_supervisor: [], p_vendedor: [], p_fornecedor: [],
        p_ano: null, p_mes: null, p_tipovenda: [], p_rede: [], p_categoria: []
    });

    if (initialError) console.error('Erro ao inicializar filtros de Metas:', initialError);
    const filterData = initialData || {};

    const years = Array.from(new Set([...(filterData.anos || []).map(Number), currentYear])).sort((a,b)=>b-a);
    preserveSelect(anoSelect, years.map(y => `<option value="${y}">${y}</option>`).join(''), currentYear);
    let monthsHtml = '';
    for (let i=1;i<=12;i++) {
        const label = window.MONTHS_PT ? window.MONTHS_PT[i] : i;
        monthsHtml += `<option value="${i}">${label}</option>`;
    }
    preserveSelect(mesSelect, monthsHtml, currentMonth);
    anoSelect.value = String(currentYear);
    mesSelect.value = String(currentMonth);
    if (impAno) { impAno.innerHTML = anoSelect.innerHTML; impAno.value = anoSelect.value; }
    if (impMes) { impMes.innerHTML = mesSelect.innerHTML; impMes.value = mesSelect.value; }

    const normalizeSuppliers = (items) => {
        const normalized = (items || []).map(item => ({
            cod: String(item?.cod ?? item?.codigo ?? item ?? ''),
            name: String(item?.name ?? item?.nome ?? item?.cod ?? item?.codigo ?? item ?? '')
        }));
        const hasQuaker = normalized.some(x => x.cod === '1119_QUAKER');
        const hasKerococo = normalized.some(x => x.cod === '1119_KEROCOCO');
        const visible = normalized
            .filter(x => !['1119_QUAKER','1119_KEROCOCO'].includes(x.cod))
            .map(x => ({ cod: x.cod, name: x.name }));
        if (hasQuaker || hasKerococo) visible.push({ cod: '1119_QUAKER_KEROCOCO', name: 'QUAKER / KEROCOCO' });
        return visible;
    };

    goalsBranchOptions = filterData.filiais || [];
    let optionSets = {
        filiais: goalsBranchOptions,
        fornecedores: normalizeSuppliers(filterData.fornecedores || []),
        supervisores: filterData.supervisors || [],
        vendedores: filterData.vendedores || [],
        categorias: filterData.categorias || []
    };

    const setButtonDefault = (control) => {
        if (!control?.btn) return;
        const span = control.btn.querySelector('span');
        if (span && control.selected.length === 0) span.textContent = control.allLabel;
    };

    const setupControl = (control, items, callback) => {
        if (!control?.btn || !control?.dropdown) return;
        const visibleItems = [...(items || [])];
        const visibleValues = new Set(visibleItems.map(item => String(control.isObject ? item?.cod : item)));
        control.selected.forEach(value => {
            if (visibleValues.has(String(value))) return;
            visibleItems.push(control.isObject ? { cod: String(value), name: String(value) } : String(value));
        });
        window.setupMultiSelect(
            control.btn,
            control.dropdown,
            control.dropdown,
            visibleItems,
            control.selected,
            callback,
            !!control.isObject,
            null
        );
        setButtonDefault(control);
    };

    let refreshTimer = null;
    let refreshPending = false;
    const hasOpenDropdown = () => Object.values(controls).some(control =>
        control?.dropdown && !control.dropdown.classList.contains('hidden')
    );
    const scheduleRender = () => {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
            refreshTimer = null;
            if (hasOpenDropdown() || !refreshPending) return;
            refreshPending = false;
            const goalsView = document.getElementById('goals-view');
            if (goalsView && !goalsView.classList.contains('hidden')) renderGoalsView();
        }, 120);
    };
    const triggerRender = () => {
        refreshPending = true;
        if (!hasOpenDropdown()) scheduleRender();
    };

    const optionSetByControl = {
        filial: 'filiais', fornecedor: 'fornecedores', supervisor: 'supervisores',
        vendedor: 'vendedores', categoria: 'categorias'
    };
    Object.entries(controls).forEach(([key, control]) => {
        setupControl(control, optionSets[optionSetByControl[key]] || [], triggerRender);
    });

    anoSelect.addEventListener('change', triggerRender);
    mesSelect.addEventListener('change', triggerRender);

    const goalsClearFiltersBtn = document.getElementById('goals-clear-filters-btn');
    if (goalsClearFiltersBtn) {
        goalsClearFiltersBtn.addEventListener('click', () => {
            anoSelect.value = String(currentYear);
            mesSelect.value = String(currentMonth);
            Object.values(multi).forEach(arr => arr.splice(0));
            Object.entries(controls).forEach(([key, control]) => {
                setupControl(control, optionSets[optionSetByControl[key]] || [], triggerRender);
            });
            Object.values(controls).forEach(setButtonDefault);
            triggerRender();
        });
    }

    document.addEventListener('click', (e) => {
        const dropdowns = Object.values(controls).map(control => control?.dropdown);
        const buttons = Object.values(controls).map(control => control?.btn);
        const anyClosed = handleDropdownsClickaway(e, dropdowns, buttons);
        if (anyClosed && !hasOpenDropdown() && refreshPending) scheduleRender();
    });

    const metricBtns = document.querySelectorAll('.goals-metric-btn');
    metricBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            metricBtns.forEach(b => {
                b.classList.remove('active', 'bg-orange-600', 'text-white');
                b.classList.add('bg-white/5', 'text-slate-400');
            });
            e.currentTarget.classList.remove('bg-white/5', 'text-slate-400');
            e.currentTarget.classList.add('active', 'bg-orange-600', 'text-white');
            currentGoalsMetric = e.currentTarget.dataset.metric;
            if (refreshTimer === null) renderGoalsChart(parseInt(anoSelect.value,10) || currentYear, multi);
        });
    });
}

// --- IMPORT MODAL LOGIC ---
document.addEventListener('DOMContentLoaded', () => {
    
    // Growth Input Listeners
    const inputGrowth = document.getElementById('goals-growth-input');
    const saveGrowthBtn = document.getElementById('goals-growth-save-btn');
    
    if (inputGrowth && saveGrowthBtn) {
        // Prevent duplicate listeners
        if (!saveGrowthBtn.dataset.listenerAttached) {
            saveGrowthBtn.dataset.listenerAttached = 'true';
            
            inputGrowth.addEventListener('input', () => {
                inputGrowth.dataset.dirty = 'true';
                saveGrowthBtn.classList.remove('disabled:opacity-50');
                saveGrowthBtn.disabled = false;
            });
            
            saveGrowthBtn.addEventListener('click', async () => {
                const val = parseFloat(inputGrowth.value);
                if (isNaN(val)) {
                    alert('Por favor, insira um percentual válido.');
                    return;
                }
                
                if (confirm(`Deseja alterar a estimativa de crescimento do ano para ${val}%?`)) {
                    try {
                        saveGrowthBtn.disabled = true;
                        saveGrowthBtn.textContent = 'Salvando...';
                        const ano = document.getElementById('goals-filter-ano').value;
                        const { error } = await supabase.rpc('save_meta_crescimento', {
                            p_ano: parseInt(ano),
                            p_percentual: val
                        });
                        
                        if (error) throw error;
                        
                        clearGoalsQueryCache();
                        inputGrowth.dataset.dirty = '';
                        await renderGoalsChart(ano, window.goalsMultiFilters || {});
                    } catch (error) {
                        console.error('Error saving growth:', error);
                        alert('Erro ao salvar o percentual.');
                    } finally {
                        saveGrowthBtn.textContent = 'Aplicar';
                        saveGrowthBtn.disabled = false;
                    }
                }
            });
        }
    }

        const importBtn = document.getElementById('goals-sv-import-btn');
    const importModal = document.getElementById('import-goals-modal');
    if (!importModal) return;

    const importCloseBtn = document.getElementById('import-goals-close-btn');
    const importCancelBtn = document.getElementById('import-goals-cancel-btn');
    const importAnalyzeBtn = document.getElementById('import-goals-analyze-btn');
    const importConfirmBtn = document.getElementById('import-goals-confirm-btn');
    const importTextarea = document.getElementById('import-goals-textarea');
    const analysisContainer = document.getElementById('import-analysis-container');
    const analysisBody = document.getElementById('import-analysis-table-body');
    const analysisBadges = document.getElementById('import-summary-badges');
    const dropZone = document.getElementById('import-drop-zone');
    const fileInput = document.getElementById('import-goals-file');
    const importPaginationControls = document.getElementById('import-pagination-controls');
    let importInputRevision = 0;
    const invalidateImportPreview = () => {
        importInputRevision++;
        pendingImportUpdates = [];
        importConfirmBtn.disabled = true;
        analysisContainer.classList.add('hidden');
        analysisBadges.textContent = '';
        return importInputRevision;
    };
    importTextarea.addEventListener('input', invalidateImportPreview);
    
    // Setup event listeners for the modal visibility
    if (importBtn) {
        importBtn.addEventListener('click', () => {
            importModal.classList.remove('hidden');
            importTextarea.value = '';
            invalidateImportPreview();
        });
    }

    const closeModal = () => { invalidateImportPreview(); importModal.classList.add('hidden'); };
    importCloseBtn.addEventListener('click', closeModal);
    importCancelBtn.addEventListener('click', closeModal);

    // Analyze Button Logic
    importAnalyzeBtn.addEventListener('click', async () => {
        const revision = invalidateImportPreview();
        try {
            const text = importTextarea.value;
            if (!text.trim()) {
                alert("A área de texto está vazia. Cole os dados.");
                return;
            }
            
            // The workbook contains entity codes and adjusted values: preview is entirely local.
            if (revision !== importInputRevision) return;
            // Reusing the parseGoalsSvStructure (from legacy code)
            const updates = parseGoalsSvStructure(text, { includeHierarchy: true });
            const importProblems = DashboardGoals.validateImport(updates);
            if (importProblems.length) throw new Error(importProblems.join(' '));

            if (!updates || updates.length === 0) {
                alert("Nenhum dado válido encontrado para atualização. Verifique o formato.");
                return;
            }
            
            pendingImportUpdates = updates;
            importTablePage = 1;
            renderImportTable();
            
            analysisBadges.innerHTML = `<span class="bg-blue-600 text-white px-3 py-1 rounded-full text-xs font-bold">${updates.length} Registros</span>`;
            const discrepancies = DashboardGoals.importReconciliation(updates);
            if (discrepancies.length) {
                const warning = document.createElement('p');
                warning.className = 'text-amber-300 text-xs whitespace-pre-line w-full mt-2';
                warning.textContent = 'Confira os totais da planilha. A importação preservará o GV informado:\n' + discrepancies.join('\n');
                analysisBadges.appendChild(warning);
            }
            analysisContainer.classList.remove('hidden');
            analysisContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
            
            importConfirmBtn.disabled = false;
            importConfirmBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        } catch (e) {
            console.error("Erro ao analisar dados importados:", e);
            pendingImportUpdates = [];
            importConfirmBtn.disabled = true;
            importConfirmBtn.classList.add('opacity-50', 'cursor-not-allowed');
            analysisContainer.classList.add('hidden');
            alert("Erro ao analisar dados: " + e.message);
        }
    });



    // Save logic
    importConfirmBtn.addEventListener('click', async () => {
        if (importConfirmBtn.disabled || pendingImportUpdates.length === 0) return;
        const originalText = importConfirmBtn.innerHTML;
        importConfirmBtn.innerHTML = "Salvando...";
        importConfirmBtn.disabled = true;

        try {
            // Map the parsed updates back to the DB schema
            const dbPayload = pendingImportUpdates.map(u => {
                let metrica = 'FAT';
                if (u.type === 'vol') metrica = 'VOL';
                if (u.type === 'pos') metrica = 'POS';
                if (u.type === 'mix') metrica = 'MIX';
                
                return {
                    ano: parseInt(document.getElementById('import-goals-ano').value, 10) || currentGoalsAno,
                    mes: parseInt(document.getElementById('import-goals-mes').value, 10) || currentGoalsMes,
                    codusur: u.codusur || globalRcaCodeByName.get(u.seller) || u.seller,
                    vendedor_nome: u.seller,
                    categoria: u.category,
                    metrica: metrica,
                    valor_ajuste: u.val,
                    nivel: u.nivel, codigo_entidade: u.codigo_entidade,
                    supervisor_codigo: u.supervisor_codigo || null, origem: u.origem
                };
            });

            const res = await supabase.rpc('import_metas_planilha', { p_metas_json: dbPayload });
            
            if (res.error) throw res.error;

            clearGoalsQueryCache();
            alert("Metas atualizadas com sucesso! Os gráficos usarão os novos valores ao abrir o dashboard.");
            closeModal();

            // Switch the main dashboard filters to the imported month/year to immediately show the new data
            const importedAno = document.getElementById('import-goals-ano').value;
            const importedMes = document.getElementById('import-goals-mes').value;
            const anoSelect = document.getElementById('goals-filter-ano');
            const mesSelect = document.getElementById('goals-filter-mes');
            if (anoSelect && importedAno) anoSelect.value = importedAno;
            if (mesSelect && importedMes) mesSelect.value = importedMes;

            renderGoalsView(); // Refresh the table
        } catch (e) {
            console.error("Erro ao salvar metas:", e);
            alert("Erro ao salvar metas: " + e.message);
        } finally {
            importConfirmBtn.innerHTML = originalText;
            importConfirmBtn.disabled = pendingImportUpdates.length === 0;
            importConfirmBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        }
    });


    function processExcelFile(file) {
        if (!file) return;
        const revision = invalidateImportPreview();
        const reader = new FileReader();
        reader.onload = (e) => {
            if (revision !== importInputRevision) return;
            try {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, {type: 'array'});
                
                const sheetName = workbook.SheetNames[0];
                const sheet = workbook.Sheets[sheetName];
                
                // Convert to TSV for the parser
                const tsv = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' })
                            .map(row => row.map(value => String(value).replace(/[\t\r\n]/g, ' ')).join('\t')).join('\n');
                
                // Update UI
                const importTextarea = document.getElementById('import-goals-textarea');
                if (importTextarea) importTextarea.value = tsv;
                
                if (dropZone) {
                    dropZone.innerHTML = `
                        <svg class="w-12 h-12 text-green-500 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg>
                        <p class="text-green-400 font-bold mb-2">Sucesso!</p>
                        <p class="text-slate-400 text-sm">${file.name} carregado.</p>
                    `;
                }
                
                // Auto-analyze
                const importAnalyzeBtn = document.getElementById('import-goals-analyze-btn');
                if (importAnalyzeBtn) importAnalyzeBtn.click();

            } catch (err) {
                console.error(err);
                if (dropZone) {
                    dropZone.innerHTML = `
                        <svg class="w-12 h-12 text-red-500 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                        <p class="text-red-400 font-bold mb-2">Erro!</p>
                        <p class="text-slate-400 text-sm">Falha ao ler o arquivo.</p>
                    `;
                }
            }
        };
        reader.readAsArrayBuffer(file);
    }

    if (fileInput) {
        fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            processExcelFile(file);
        });
    }

    if (dropZone) {
        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
            dropZone.addEventListener(eventName, preventDefaults, false);
        });

        function preventDefaults(e) {
            e.preventDefault();
            e.stopPropagation();
        }

        ['dragenter', 'dragover'].forEach(eventName => {
            dropZone.addEventListener(eventName, () => {
                dropZone.classList.add('border-teal-500', 'bg-slate-700/50');
            }, false);
        });

        ['dragleave', 'drop'].forEach(eventName => {
            dropZone.addEventListener(eventName, () => {
                dropZone.classList.remove('border-teal-500', 'bg-slate-700/50');
            }, false);
        });

        dropZone.addEventListener('drop', (e) => {
            const dt = e.dataTransfer;
            const files = dt.files;
            if (files && files.length > 0) {
                processExcelFile(files[0]);
            }
        }, false);
    }
});


import { loadClosingData } from "./presentation-load.mjs?v=1";
import {addPromoterSlides, promoterClosingKey} from "./presentation-promoters.mjs?v=11";
import { isVendorRankingEligible } from "./vendor-ranking.mjs?v=20261001-all-rankings";
import { cascadeFilters } from "./loja-perfeita-filters.mjs?v=20261113-coordinator";
import { renderDispute } from "./presentation-dispute.mjs?v=20261001-all-rankings";
import supabase from "./supabase.js";
import { rankClosingVendors } from "./presentation-top-ranking.mjs?v=1";
import {
  buildClosingBranchTargets, buildClosingTargets, closingAttainment,
  closingEntityCode, closingSupervisorBranch, kilogramsToTonnes,
} from "./presentation-targets.mjs?v=20261203";

// Improve Chart.js resolution
if (typeof window !== 'undefined' && typeof window.Chart !== 'undefined') {
    window.Chart.defaults.devicePixelRatio = Math.max(window.devicePixelRatio || 1, 2);
}

// presentation.js

document.addEventListener("DOMContentLoaded", async () => {

  // Initialize Swiper
  const swiper = new Swiper(".mySwiper", {
    pagination: {
      el: ".swiper-pagination",
      clickable: true,
    },
    navigation: {
      nextEl: ".swiper-button-next",
      prevEl: ".swiper-button-prev",
    },
    keyboard: {
      enabled: true,
    },
    effect: "fade", // Gives a nice presentation transition effect
    fadeEffect: {
      crossFade: true,
    },
  });

  const overlay = document.getElementById("loading-overlay");
  const btnDownload = document.getElementById("download-docx-btn");
  const openModalBtn = document.getElementById("open-summary-modal-btn");
  const closeModalBtn = document.getElementById("close-summary-modal-btn");
  const summaryModal = document.getElementById("summary-modal");
  const summaryModalBackdrop = document.getElementById(
    "summary-modal-backdrop",
  );
  const summaryModalContent = document.getElementById("summary-modal-content");

  const rankingModal = document.getElementById("ranking-modal");
  const rankingModalContent = document.getElementById("ranking-modal-content");


  // Modal open/close logic
  function openModal() {
    summaryModal.classList.remove("hidden");
    summaryModal.classList.add("flex");

    // Slight delay to allow display:flex to apply before transitioning opacity
    requestAnimationFrame(() => {
      summaryModalBackdrop.classList.remove("opacity-0");
      summaryModalBackdrop.classList.add("opacity-100");

      summaryModalContent.classList.remove("scale-95", "opacity-0");
      summaryModalContent.classList.add("scale-100", "opacity-100");
    });
  }

  function closeModal() {
    summaryModalBackdrop.classList.remove("opacity-100");
    summaryModalBackdrop.classList.add("opacity-0");

    summaryModalContent.classList.remove("scale-100", "opacity-100");
    summaryModalContent.classList.add("scale-95", "opacity-0");

    setTimeout(() => {
      summaryModal.classList.add("hidden");
      summaryModal.classList.remove("flex");
    }, 300); // Matches Tailwind transition duration
  }

  if (openModalBtn) openModalBtn.addEventListener("click", openModal);
  if (closeModalBtn) closeModalBtn.addEventListener("click", closeModal);
  if (summaryModalBackdrop)
    summaryModalBackdrop.addEventListener("click", closeModal);

  function closeRankingModal() {
    rankingBackdrop.classList.remove("opacity-100");
    rankingBackdrop.classList.add("opacity-0");

    rankingModalContent.classList.remove("scale-100", "opacity-100");
    rankingModalContent.classList.add("scale-95", "opacity-0");

    setTimeout(() => {
      rankingModal.classList.add("hidden");
      rankingModal.classList.remove("flex");
    }, 300);
  }


  const closeRankingBtn = document.getElementById("close-ranking-modal-btn");
  const rankingBackdrop = document.getElementById("ranking-modal-backdrop");
  if (closeRankingBtn) closeRankingBtn.addEventListener("click", closeRankingModal);
  if (rankingBackdrop) rankingBackdrop.addEventListener("click", closeRankingModal);

  let closingTargets = buildClosingTargets([], []);

  async function loadClosingTargets(period) {
    const args = { p_ano: Number(period?.ano), p_mes: Number(period?.mes) };
    if (!Number.isInteger(args.p_ano) || !Number.isInteger(args.p_mes)) return buildClosingTargets([], []);
    const rows = await Promise.all(["get_metas_planilha", "get_metas_sv"].map(async (rpc) => {
      try {
        const { data, error } = await supabase.rpc(rpc, args);
        if (error) throw error;
        return data;
      } catch (error) {
        console.warn("Metas do fechamento temporariamente indisponíveis:", rpc, error);
        return [];
      }
    }));
    return buildClosingTargets(rows[0], rows[1]);
  }

  let presentationData = null;
  let aiAnalysisText = null;

  async function loadData() {
    try {
      // If no period is specified, the server resolves the latest one.

      const urlParams = new URLSearchParams(window.location.search);
      const p_ano = urlParams.get('ano') || null;
      const p_mes = urlParams.get('mes') || null;

      const rpcData = await loadClosingData(supabase.rpc.bind(supabase), { p_ano, p_mes }, () => {
        document.getElementById("loader-subtext").textContent =
          "A consulta demorou mais que o previsto. Tentando novamente...";
      });

      window.currentPresentationData = rpcData;

      // Set header subtitle based on data returned
      if (rpcData.global && rpcData.global.length > 0) {
        const mes = rpcData.meta.curr.mes;
        const ano = rpcData.meta.curr.ano;
        const monthNames = [
          "Janeiro",
          "Fevereiro",
          "Março",
          "Abril",
          "Maio",
          "Junho",
          "Julho",
          "Agosto",
          "Setembro",
          "Outubro",
          "Novembro",
          "Dezembro",
        ];
        document.getElementById("presentation-subtitle").textContent =
          `Fechamento Comercial - ${monthNames[mes - 1]} ${ano}`;
      }

      closingTargets = await loadClosingTargets(rpcData.meta?.curr);
      renderSlides(rpcData);
      if (urlParams.get('promotores') === '1') {
        try {
          const closing = JSON.parse(sessionStorage.getItem(promoterClosingKey) || 'null');
          if (!closing || closing.year !== Number(rpcData.meta.curr.ano) || closing.month !== Number(rpcData.meta.curr.mes)) {
            throw new Error('O Excel dos promotores não está disponível para esse período.');
          }
          const anchor = document.getElementById('presentation-thanks-slide');
          addPromoterSlides(anchor, closing);
          swiper.update();
          swiper.pagination?.render();
          swiper.pagination?.update();
        } catch (error) {
          console.error('Erro ao incluir fechamento dos promotores:', error);
          alert('Não foi possível incluir o fechamento de promotores. Gere a apresentação novamente com o Excel.');
        }
      }
      
      // Init new slides
      if (typeof window.renderCategoriasDispute === 'function') {
          window.renderCategoriasDispute(rpcData, 'geral');
      }

      if (typeof window.initLojaPerfeitaSlide === 'function') {
          const m = rpcData.meta.curr.mes;
          const a = rpcData.meta.curr.ano;
          window.initLojaPerfeitaSlide(a, m);
      }


      // The summary is optional. Don't block the slides while it is generated.
      const { ano, mes } = rpcData.meta.curr;
      overlay.style.display = "none";
      if (openModalBtn) openModalBtn.classList.remove("hidden");
      void generateAiAnalysis(String(ano), String(mes)).then(text => {
        aiAnalysisText = text;
        const analysisContent = document.getElementById("ai-analysis-content");
        analysisContent.classList.add("whitespace-pre-wrap");
        analysisContent.textContent = text;
        btnDownload.disabled = false;
      }).catch(error => {
        console.warn("Análise automática temporariamente indisponível:", error);
        document.getElementById("ai-analysis-content").textContent =
          "Não foi possível gerar a análise automática.";
      });

    } catch (err) {
      console.error("Erro na Apresentação:", err);
      alert("Erro ao carregar dados: " + err.message);
    } finally {
      overlay.style.display = "none";
    }
  }


  // --- Categorias Dispute Logic ---
  window.renderCategoriasDispute = renderDispute;



  // --- RENDER LOGIC (Adapted from app.js) ---
    function renderSlides(data) {
    globalVendedoresData = (data.top_vendedores || []).filter(isVendorRankingEligible);
    renderGeral(data.global);

    const targetYear = data.meta?.curr?.ano || new Date().getFullYear();
    const targetMonthIdx =
      (data.meta?.curr?.mes || new Date().getMonth() + 1) - 1;
    setupFilial(data.filiais, data.supervisores);
        setupVendedores(data.top_vendedores, closingTargets.sellerTargets);
  }

  function buildCard(
    title,
    value,
    prevValTrim,
    prevValAno,
    isCurrency,
    { isPercentage = false, lowerIsBetter = false, target, formatter, targetPending = false } = {},
  ) {
    const metricFormat = formatter || (isCurrency ? formatCurrency : isPercentage ? formatPercent : formatNumber);
    const valFmt = metricFormat(value);

    const increaseColor = lowerIsBetter ? "text-red-400" : "text-emerald-400";
    const decreaseColor = lowerIsBetter ? "text-emerald-400" : "text-red-400";

    let varColorTrim = "text-slate-400";
    let varIconTrim = "";
    let varTextTrim = "-";

    if (
      prevValTrim !== undefined &&
      prevValTrim !== null &&
      prevValTrim !== 0
    ) {
      const variacao = ((value - prevValTrim) / Math.abs(prevValTrim)) * 100;
      const variacaoFmt = formatPercent(variacao);
      if (variacao > 0) {
        varColorTrim = increaseColor;
        varIconTrim = "↑";
        varTextTrim = `+${variacaoFmt}`;
      } else if (variacao < 0) {
        varColorTrim = decreaseColor;
        varIconTrim = "↓";
        varTextTrim = `${variacaoFmt}`;
      } else {
        varTextTrim = "0%";
      }
    } else if (prevValTrim === 0 && value > 0) {
      varColorTrim = increaseColor;
      varIconTrim = "↑";
      varTextTrim = "+100%";
    }

    let varColorAno = "text-slate-400";
    let varIconAno = "";
    let varTextAno = "-";

    if (prevValAno !== undefined && prevValAno !== null && prevValAno !== 0) {
      const variacao = ((value - prevValAno) / Math.abs(prevValAno)) * 100;
      const variacaoFmt = formatPercent(variacao);
      if (variacao > 0) {
        varColorAno = increaseColor;
        varIconAno = "↑";
        varTextAno = `+${variacaoFmt}`;
      } else if (variacao < 0) {
        varColorAno = decreaseColor;
        varIconAno = "↓";
        varTextAno = `${variacaoFmt}`;
      } else {
        varTextAno = "0%";
      }
    } else if (prevValAno === 0 && value > 0) {
      varColorAno = increaseColor;
      varIconAno = "↑";
      varTextAno = "+100%";
    }

    return `
            <div class="presentation-card" ${title === 'Devoluções' ? 'onclick="window.openRankingModal(\'dev\')" style="cursor:pointer"' : ""} ${title === 'Bonificações' ? 'onclick="window.openRankingModal(\'bon\')" style="cursor:pointer"' : ""} ${title === 'Perdas' ? 'onclick="window.openRankingModal(\'per\')" style="cursor:pointer"' : ""}>
                <div class="metric-label">${title}</div>
                <div class="metric-value">${valFmt}</div>
                ${target !== undefined ? closingTargetLine(value, target, metricFormat, false, targetPending) : ""}

                <div class="mt-4 grid grid-cols-2 gap-2 text-sm border-t border-white/10 pt-2">
                    <div class="flex flex-col">
                         <span class="text-xs text-slate-500 font-normal mb-0.5">vs Trim. Ant.</span>
                         <span class="font-medium ${varColorTrim} flex items-center gap-1">${varIconTrim} ${varTextTrim}</span>
                    </div>
                    <div class="flex flex-col border-l border-white/10 pl-2">
                         <span class="text-xs text-slate-500 font-normal mb-0.5">vs Ano Ant.</span>
                         <span class="font-medium ${varColorAno} flex items-center gap-1">${varIconAno} ${varTextAno}</span>
                    </div>
                </div>

            </div>
        `;
  }

  function formatClosingTonnes(tonnes) {
    if (tonnes === null || tonnes === undefined) return "—";
    return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(tonnes)} t`;
  }

  function closingTargetLine(value, target, format, compact = false, pending = false) {
    if (pending) return '<div class="mt-1 text-xs text-slate-400" role="status">Carregando meta…</div>';
    const percent = closingAttainment(value, target);
    const percentColor = percent === null ? "text-slate-400" : percent >= 100 ? "text-emerald-300" : "text-amber-300";
    const shownTarget = target === null ? "—" : format(target);
    return `<div class="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs ${compact ? 'whitespace-nowrap' : ''}">
      <span class="text-slate-400">Meta: <span class="text-slate-200">${shownTarget}</span></span>
      <span class="${percentColor} font-semibold">${percent === null ? "—" : formatPercent(percent)} atingido</span>
    </div>`;
  }

  const emptyClosingGroup = {
    fat_atual: 0, ton_atual: 0, pos_atual: 0,
    dev_atual: 0, bonificacao_atual: 0, perdas_atual: 0,
  };

  function renderGeral(geralData) {
    if (geralData) globalGeralData = geralData;
    if (window.currentPresentationData && window.currentPresentationData.chart_data) {
        const targetYear = window.currentPresentationData.meta?.curr?.ano || new Date().getFullYear();
        const targetMonthIdx = (window.currentPresentationData.meta?.curr?.mes || new Date().getMonth() + 1) - 1;
        renderEvolutionChart(window.currentPresentationData.chart_data, targetYear, targetMonthIdx);
    }
    const containerTop = document.getElementById("presentation-geral-cards-top");
    const containerMiddle = document.getElementById("presentation-geral-cards-middle");

    if (!globalGeralData || globalGeralData.length === 0) {
      containerTop.innerHTML = '<p class="text-slate-400">Sem dados.</p>';
      containerMiddle.innerHTML = '';
      return;
    }
    const d = globalGeralData.find((g) => g.group_name === currentGeralFilter) || emptyClosingGroup;
    const targets = closingTargets.company?.[currentGeralFilter];

    containerTop.innerHTML = `
            ${buildCard("Faturamento Total", d.fat_atual, d.fat_trim, d.fat_ant, true, { target: targets?.fat ?? null })}
            ${buildCard(currentGeralFilter === 'Geral' ? "Toneladas (Salty + Foods)" : `Toneladas ${currentGeralFilter}`,
              kilogramsToTonnes(d.ton_atual), kilogramsToTonnes(d.ton_trim), kilogramsToTonnes(d.ton_ant), false,
              { target: targets?.ton ?? null, formatter: formatClosingTonnes })}
            ${buildCard("Positivação Total", d.pos_atual, d.pos_trim, d.pos_ant, false, { target: targets?.pos ?? null })}
        `;

    containerMiddle.innerHTML = `
            ${buildCard("Devoluções", d.dev_atual, d.dev_trim, d.dev_ant, true, { lowerIsBetter: true })}
            ${buildCard("Bonificações", d.bonificacao_atual, d.bonificacao_trim, d.bonificacao_ant, true, { lowerIsBetter: true })}
            ${buildCard("Perdas", d.perdas_atual, d.perdas_trim, d.perdas_ant, true, { lowerIsBetter: true })}
        `;
  }

  function renderEvolutionChart(chartData, targetYear, targetMonthIndex) {
    const canvas = document.getElementById("presentation-evolution-chart");
    if (!canvas || !chartData || chartData.length === 0) return;

    // format chartData for current and previous year
    const prevYear = targetYear - 1;
    const months = [
      "Jan",
      "Fev",
      "Mar",
      "Abr",
      "Mai",
      "Jun",
      "Jul",
      "Ago",
      "Set",
      "Out",
      "Nov",
      "Dez",
    ];

    const currData = new Array(12).fill(0);
    const prevData = new Array(12).fill(0);

    chartData
      .filter((d) => d.group_name === currentGeralFilter)
      .forEach((d) => {
      const mIdx = d.mes - 1;
      if (d.ano === targetYear && mIdx >= 0 && mIdx < 12)
        currData[mIdx] += Number(d.faturamento);
      if (d.ano === prevYear && mIdx >= 0 && mIdx < 12)
        prevData[mIdx] += Number(d.faturamento);
    });

    // Find best month of current year (only considering up to target month to be safe, or all available)
    let bestMonthIdx = -1;
    let maxVal = -1;
    currData.forEach((val, idx) => {
      if (val > maxVal) {
        maxVal = val;
        bestMonthIdx = idx;
      }
    });

    // If best month is found, we can place the star on target month if requested, but instructions said:
    // "ícone de estrela acima da coluna do melhor mês do ano atual que, para o cenário atual, será posicionado no próprio mês em análise."
    // Interpreting as: The star goes on the best month. If the instruction specifically meant forcing it to the target month, we will set it to target month, but usually it means dynamic best month. Let's stick to dynamically calculating the best month, or if forced to current month:
    // Let's force it to target month if it's strictly requested, but "melhor mês do ano atual" implies a calculation. Let's use the calculated best month.

    const ctx = canvas.getContext("2d");

    // Custom plugin to draw star
    const drawStarPlugin = {
      id: "drawStarPlugin",
      afterDatasetsDraw(chart, args, pluginOptions) {
        const {
          ctx,
          data,
          chartArea: { top },
          scales: { x, y },
        } = chart;
        ctx.save();

        const meta = chart.getDatasetMeta(0); // dataset 0 is current year
        if (bestMonthIdx >= 0 && meta.data[bestMonthIdx]) {
          const bar = meta.data[bestMonthIdx];
          const xPos = bar.x;
          const yPos = bar.y - 15; // slightly above bar

          ctx.font = "20px Arial";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          // ctx.fillStyle = '#facc15';
          ctx.fillText("⭐", xPos, yPos);
        }
        ctx.restore();
      },
    };

    if (window.presentationEvolutionChartInstance) {
      window.presentationEvolutionChartInstance.destroy();
    }

    // Custom colors for current month highlight
    const bgColorsCurr = currData.map((_, i) =>
      i === targetMonthIndex ? "#d946ef" : "#a21caf",
    ); // fuchsia highlight vs purple

    window.presentationEvolutionChartInstance = new Chart(ctx, {
      type: "bar",
      data: {
        labels: months,
        datasets: [
          {
            label: `Ano Atual (${targetYear})`,
            data: currData,
            backgroundColor: bgColorsCurr,
            borderRadius: 4,
            borderSkipped: false,
          },
          {
            label: `Ano Anterior (${prevYear})`,
            data: prevData,
            backgroundColor: "#334155", // slate-700
            borderRadius: 4,
            borderSkipped: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            labels: { color: "#cbd5e1" },
          },
          tooltip: {
            callbacks: {
              label: (context) => formatCurrency(context.raw),
            },
          },
          datalabels: { display: false }, // disable datalabels if plugin is loaded globally
        },
        scales: {
          x: {
            ticks: { color: "#94a3b8" },
            grid: { display: false },
          },
          y: {
            grace: "15%",
            ticks: {
              color: "#94a3b8",
              callback: (val) => {
                if (val >= 1000000) return (val / 1000000).toFixed(1) + "M";
                if (val >= 1000) return (val / 1000).toFixed(0) + "k";
                return val;
              },
            },
            grid: { color: "rgba(255, 255, 255, 0.05)" },
          },
        },
      },
      plugins: [drawStarPlugin],
    });
  }

  function setupFilial(filialData, supervisoresData) {
    if (filialData) globalFilialData = filialData;
    const categoriasData = (window.currentPresentationData && window.currentPresentationData.categorias) || [];
    const select = document.getElementById("presentation-filial-select");
    const containerCards = document.getElementById("presentation-filial-cards");
    const tbodySup = document.getElementById("presentation-supervisor-tbody");

    if (!filialData || filialData.length === 0) {
      containerCards.innerHTML = '<p class="text-slate-400">Sem dados.</p>';
      return;
    }

    // Populate Select
    // Get unique filiais filtering out 'Global' and grouping by dimension
    const uniqueFiliais = [
      ...new Set(
        filialData
          .filter((f) => f.group_name === "Geral" && f.dimension !== "Global")
          .map((f) => f.dimension),
      ),
    ];
    select.innerHTML = uniqueFiliais
      .map((f) => `<option value="${f}">${f}</option>`)
      .join("");

    const goalCache = new Map();
    const goalResolved = new Map();
    const allSupervisors = supervisoresData || [];
    const period = window.currentPresentationData?.meta?.curr;

    function loadBranchTargets(filialName) {
      if (!goalCache.has(filialName)) {
        const supervisors = [...new Set(allSupervisors.filter(s => closingSupervisorBranch(s) === filialName)
          .map(s => s.codsupervisor == null ? "" : String(s.codsupervisor).trim()).filter(Boolean))];
        const request = (async () => {
          try {
            const { data, error } = await supabase.rpc("get_closing_presentation_targets", {
              p_ano: Number(period?.ano), p_mes: Number(period?.mes), p_filial: filialName, p_supervisores: supervisors,
            });
            if (error) throw error;
            return buildClosingBranchTargets(data);
          } catch (error) {
            console.warn("Metas da filial temporariamente indisponíveis:", error);
            return buildClosingBranchTargets(null);
          }
        })();
        goalCache.set(filialName, request);
        request.then((targets) => {
          goalResolved.set(filialName, targets);
          if (currentFilialSelected === filialName) renderFilial(filialName);
        });
      }
    }

    const renderFilial = (filialName) => {
      currentFilialSelected = filialName;
      const branchTargets = goalResolved.get(filialName);
      loadBranchTargets(filialName);
      const targets = branchTargets?.branch?.[currentFilialFilter];
      const targetPending = !branchTargets;
      const fd = globalFilialData.find((f) => f.dimension === filialName && f.group_name === currentFilialFilter) || emptyClosingGroup;
      containerCards.innerHTML = `
                ${buildCard("Faturamento", fd.fat_atual, fd.fat_trim, fd.fat_ant, true, { target: targets?.fat ?? null, targetPending })}
                ${buildCard(currentFilialFilter === 'Geral' ? "Toneladas (Salty + Foods)" : `Toneladas ${currentFilialFilter}`,
                  kilogramsToTonnes(fd.ton_atual), kilogramsToTonnes(fd.ton_trim), kilogramsToTonnes(fd.ton_ant), false,
                  { target: targets?.ton ?? null, formatter: formatClosingTonnes, targetPending })}
                ${buildCard("Positivação", fd.pos_atual, fd.pos_trim, fd.pos_ant, false, { target: targets?.pos ?? null, targetPending })}
            `;

      // Keep supervisors visible at zero when the selected group has no sale.
      const branchSupervisors = allSupervisors.filter(s => closingSupervisorBranch(s) === filialName);
      const key = (s) => closingEntityCode(s.codsupervisor) || s.dimension;
      const rows = new Map();
      for (const s of branchSupervisors) {
        if (s.group_name === "Geral") rows.set(key(s), {...s, ...emptyClosingGroup, fat_ant: null, fat_trim: null});
      }
      for (const s of branchSupervisors) if (s.group_name === currentFilialFilter) rows.set(key(s), s);
      const sups = [...rows.values()];
      tbodySup.innerHTML = sups
        .map(
          (s) => {
            const goals = branchTargets?.supervisors?.get(closingEntityCode(s.codsupervisor))?.[currentFilialFilter];
            const volume = kilogramsToTonnes(s.ton_atual);
            return `
                <tr class="hover:bg-white/5 transition-colors">
                    <td class="px-4 py-3 font-medium text-white">${s.dimension.split(" - ").slice(1).join(" - ") || s.dimension}</td>
                    <td class="px-4 py-3"><span class="font-semibold">${formatCurrency(s.fat_atual)}</span>
                      ${closingTargetLine(s.fat_atual, goals?.fat ?? null, formatCurrency, true, targetPending)}</td>
                    <td class="px-4 py-3">${renderVarBadge(s.fat_atual, s.fat_ant)}</td>
                    <td class="px-4 py-3">${renderVarBadge(s.fat_atual, s.fat_trim)}</td>
                    <td class="px-4 py-3"><span class="font-semibold">${formatClosingTonnes(volume)}</span>
                      ${closingTargetLine(volume, goals?.ton ?? null, formatClosingTonnes, true, targetPending)}</td>
                    <td class="px-4 py-3"><span class="font-semibold">${formatNumber(s.pos_atual)}</span>
                      ${closingTargetLine(s.pos_atual, goals?.pos ?? null, formatNumber, true, targetPending)}</td>
                </tr>
            `;
          },
        )
        .join("");

      // --- Categorias ---
      const renderCategoryCircle = (catName, isSalty) => {
        // Find category data for this branch
        const cd = categoriasData.find(
          (c) => c.filial === filialName && c.cat_name === catName,
        );
        const fatAtual = cd ? Number(cd.fat_atual) : 0;
        const fatTrim = cd ? Number(cd.fat_trim) : 0;

        // Meta base: 100% = Média do último trimestre + 15%
        const meta = fatTrim * 1.15;
        let pct = 0;
        if (meta > 0) {
          pct = (fatAtual / meta) * 100;
        } else if (fatAtual > 0) {
          pct = 100; // if no history but has sales
        }

        // UI clamps stroke array to 100 max visually, but text shows actual
        const strokeArray = Math.min(pct, 100).toFixed(1);
        const isUnder = pct < 100;

        let cssClass = "perf-low";
        if (pct >= 100) {
          cssClass = "perf-high";
        } else if (pct >= 90) {
          cssClass = "perf-med";
        }

        const displayName = catName;

        return `
                    <div class="circular-chart-container" tabindex="0">
                        <span class="text-[10px] font-bold text-slate-300 mb-2 truncate w-full text-center">${displayName}</span>
                        <svg viewBox="0 0 36 36" class="circular-chart ${cssClass}">
                            <path class="circle-bg"
                                d="M18 2.0845
                                a 15.9155 15.9155 0 0 1 0 31.831
                                a 15.9155 15.9155 0 0 1 0 -31.831"
                            />
                            <path class="circle"
                                stroke-dasharray="${strokeArray}, 100"
                                d="M18 2.0845
                                a 15.9155 15.9155 0 0 1 0 31.831
                                a 15.9155 15.9155 0 0 1 0 -31.831"
                            />
                            <text x="18" y="20.35" class="percentage">${pct.toFixed(0)}%</text>
                        </svg>
                        <div class="cat-tooltip text-left p-2 space-y-1">
                            <div><span class="text-slate-400">Vendido:</span> ${formatCurrency(fatAtual)}</div>
                            <div><span class="text-slate-400">Média (Tri):</span> ${formatCurrency(fatTrim)}</div>
                            <div><span class="text-slate-400">Meta (100%):</span> ${formatCurrency(meta)}</div>
                        </div>
                    </div>
                `;
      };

      const saltyContainer = document.getElementById("presentation-cat-salty");
      const foodsContainer = document.getElementById("presentation-cat-foods");

      if (saltyContainer) {
        saltyContainer.innerHTML =
          renderCategoryCircle("CHEETOS", true) +
          renderCategoryCircle("FANDANGOS", true) +
          renderCategoryCircle("DORITOS", true) +
          renderCategoryCircle("CEBOLITOS", true) +
          renderCategoryCircle("RUFFLES", true);
      }
      if (foodsContainer) {
        foodsContainer.innerHTML =
          renderCategoryCircle("TODDY", false) +
          renderCategoryCircle("TODDYNHO", false) +
          renderCategoryCircle("QUAKER", false) +
          renderCategoryCircle("KEROCOCO", false);
      }

      if (sups.length === 0)
        tbodySup.innerHTML = `<tr><td colspan="6" class="px-4 py-4 text-center text-slate-500">Nenhum supervisor encontrado.</td></tr>`;
    };

    select.addEventListener("change", (e) => renderFilial(e.target.value));
    if (uniqueFiliais.length > 0) renderFilial(uniqueFiliais[0]); // init
  }

  function renderRede(redesData, meta, globalData) {
    const container = document.getElementById("presentation-rede-cards");
    if (!redesData || redesData.length === 0) {
      container.innerHTML = '<p class="text-slate-400">Sem dados.</p>';
      return;
    }

    // Helper to remove "Rede: " prefix
    const formatDim = (dim) => (dim ? dim.replace(/^Rede:\s*/i, "") : dim);

    // Context formatting
    const monthNames = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
    const targetMonthIdx = meta?.curr?.mes ? meta.curr.mes - 1 : new Date().getMonth();
    const targetYear = meta?.curr?.ano || new Date().getFullYear();
    const monthName = monthNames[targetMonthIdx];

    // Global aggregations from ALL redes
    const totalFatGlobal = redesData.reduce((sum, r) => sum + (r.fat_atual || 0), 0);
    const totalFatTrimGlobal = redesData.reduce((sum, r) => sum + (r.fat_trim || 0), 0);
    const totalTonGlobal = redesData.reduce((sum, r) => sum + (r.ton_atual || 0), 0);
    const totalTonTrimGlobal = redesData.reduce((sum, r) => sum + (r.ton_trim || 0), 0);
    const formatTotalApprox = (val) => val >= 1000 ? `~R$ ${Math.floor(val/1000)}K` : `~R$ ${val}`;

    // Sort logic for top crescimento
    const calcVarPct = (atual, trim) => {
      if (!trim || trim === 0) return atual > 0 ? 100 : 0;
      return ((atual - trim) / Math.abs(trim)) * 100;
    };

    const redesCrescimento = [...redesData].sort((a, b) => calcVarPct(b.fat_atual, b.fat_trim) - calcVarPct(a.fat_atual, a.fat_trim)).slice(0, 3);

    // Find absolute top atacado
    const topAtacado = [...redesData].sort((a, b) => (b.fat_atual || 0) - (a.fat_atual || 0))[0] || redesData[0];
    const outrosAtacados = redesData.filter((r) => r.dimension !== topAtacado.dimension);

    const totalFatOutros = outrosAtacados.reduce((sum, r) => sum + (r.fat_atual || 0), 0);
    const totalFatTrimOutros = outrosAtacados.reduce((sum, r) => sum + (r.fat_trim || 0), 0);
    const totalFatAntOutros = outrosAtacados.reduce((sum, r) => sum + (r.fat_ant || 0), 0);

    const topNames = outrosAtacados.length > 0 ? `(${formatDim(topAtacado.dimension)} + Outros Atacados)` : `(${formatDim(topAtacado.dimension)})`;

    container.innerHTML = `
      <!-- Top Row: 4 Cards -->
      <div class="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <!-- Total Faturado -->
          <div class="presentation-card relative overflow-hidden group">
              <div class="absolute top-0 left-0 w-1 h-full bg-fuchsia-500 rounded-l-lg"></div>
              <div class="text-xs text-slate-400 font-bold uppercase mb-2 tracking-wider">TOTAL FATURADO GLOBAL (${monthName} ${targetYear})</div>
              <div class="flex justify-between items-end mb-2">
                 <div>
                    <div class="text-2xl lg:text-3xl font-extrabold text-white">${formatCurrency(totalFatGlobal)}</div>
                    <div class="text-xs text-slate-500 mt-1">${topNames}</div>
                 </div>
                 <div class="text-right">
                    <div class="text-xl lg:text-2xl font-bold ${calcVarPct(totalFatGlobal, totalFatTrimGlobal) > 0 ? 'text-emerald-400' : 'text-red-400'}">
                        ${calcVarPct(totalFatGlobal, totalFatTrimGlobal) > 0 ? '↑' : '↓'} ${formatPercent(Math.abs(calcVarPct(totalFatGlobal, totalFatTrimGlobal)))}
                    </div>
                    <div class="text-[10px] text-slate-500">vs Mês Anterior</div>
                 </div>
              </div>
              <div class="mt-4 bg-white/5 rounded px-3 py-2 text-sm text-slate-400 font-medium">
                  Valor Aproximado: ${formatTotalApprox(totalFatGlobal)}
              </div>
          </div>

          <!-- Total Toneladas -->
          <div class="presentation-card relative overflow-hidden group">
              <div class="absolute top-0 left-0 w-1 h-full bg-purple-500 rounded-l-lg"></div>
              <div class="text-xs text-slate-400 font-bold uppercase mb-2 tracking-wider">TOTAL TONELADAS GLOBAL</div>
              <div class="flex justify-between items-end mb-2">
                 <div>
                    <div class="text-2xl lg:text-3xl font-extrabold text-white">${formatNumber(totalTonGlobal)} <span class="text-base lg:text-lg font-medium text-slate-400">tons</span></div>
                    <div class="text-xs text-slate-500 mt-1">Estimado total, e.g.</div>
                 </div>
                 <div class="text-right">
                    <div class="text-xl lg:text-2xl font-bold ${calcVarPct(totalTonGlobal, totalTonTrimGlobal) > 0 ? 'text-emerald-400' : 'text-red-400'}">
                        ${calcVarPct(totalTonGlobal, totalTonTrimGlobal) > 0 ? '↑' : '↓'} ${formatPercent(Math.abs(calcVarPct(totalTonGlobal, totalTonTrimGlobal)))}
                    </div>
                    <div class="text-[10px] text-slate-500">vs Mês Anterior</div>
                 </div>
              </div>
          </div>

          <!-- Top Redes Crescimento -->
          <div class="presentation-card flex flex-col justify-center">
              <div class="text-xs text-slate-400 font-bold uppercase mb-4 tracking-wider">TOP REDES POR CRESCIMENTO</div>
              <div class="space-y-3">
                  ${redesCrescimento.map((r, i) => `
                      <div class="flex justify-between items-center text-sm font-medium">
                          <span class="text-white truncate">${i + 1}. ${formatDim(r.dimension)}</span>
                          <span class="${calcVarPct(r.fat_atual, r.fat_trim) > 0 ? 'text-emerald-400' : 'text-red-400'}">
                              ${calcVarPct(r.fat_atual, r.fat_trim) > 0 ? '+' : ''}${formatPercent(calcVarPct(r.fat_atual, r.fat_trim))}
                          </span>
                      </div>
                  `).join('')}
              </div>
          </div>

          <!-- Decorative Image -->
          <div class="hidden lg:block h-full lg:h-[260px] w-full rounded-xl border border-white/10 shadow-lg overflow-hidden">
              <img src="https://centraldovarejo.com.br/wp-content/uploads/2023/12/woman-at-work-putting-boxes-on-the-shelves-beside-2023-11-27-05-07-58-utc.jpg" alt="Resultados Atacado" class="w-full h-full object-cover object-center opacity-80 mix-blend-luminosity hover:mix-blend-normal transition-all duration-500">
          </div>
      </div>

      <!-- Bottom Row: 2 Cards -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <!-- Top Atacado -->
            <div class="presentation-card bg-gradient-to-br from-fuchsia-900/20 to-transparent border-fuchsia-500/30 flex flex-col justify-center">
                <h3 class="text-sm font-bold text-slate-300 mb-4 uppercase tracking-wider">${formatDim(topAtacado.dimension)}</h3>
                <div class="grid grid-cols-2 gap-4">
                    <div>
                        <div class="text-xs text-slate-500 mb-1">Faturamento</div>
                        <div class="text-xl font-bold text-white">${formatCurrency(topAtacado.fat_atual)}</div>
                        <div class="text-xs mt-1">${renderVarBadge(topAtacado.fat_atual, topAtacado.fat_trim)} vs Trim, ${renderVarBadge(topAtacado.fat_atual, topAtacado.fat_ant)} vs Ano</div>
                    </div>
                    <div>
                        <div class="text-xs text-slate-500 mb-1">Tonelada</div>
                        <div class="text-xl font-bold text-white">${formatNumber(topAtacado.ton_atual)}</div>
                        <div class="text-xs mt-1">${renderVarBadge(topAtacado.ton_atual, topAtacado.ton_trim)} vs Trim, ${renderVarBadge(topAtacado.ton_atual, topAtacado.ton_ant)} vs Ano</div>
                    </div>
                </div>
            </div>

            <!-- Outros Atacados -->
            <div class="presentation-card flex flex-col">
                 <div class="flex justify-between items-end mb-4 border-b border-white/10 pb-2">
                     <h3 class="text-sm font-bold text-slate-300">Outros Atacados</h3>
                     ${
                       outrosAtacados.length > 0
                         ? `
                     <div class="text-right">
                         <div class="text-sm font-bold text-white">${formatCurrency(totalFatOutros)}</div>
                         <div class="text-xs">${renderVarBadge(totalFatOutros, totalFatTrimOutros)} vs Trim, ${renderVarBadge(totalFatOutros, totalFatAntOutros)} vs Ano</div>
                     </div>
                     `
                         : ""
                     }
                 </div>
                 <div class="space-y-3 max-h-48 overflow-y-auto custom-scrollbar pr-2">
                    ${outrosAtacados
                      .map(
                        (r) => `
                        <div class="flex justify-between items-center bg-black/20 p-2 rounded gap-4 hover:bg-black/40 transition-colors">
                            <span class="text-sm font-medium text-slate-300 truncate w-40" title="${formatDim(r.dimension)}">${formatDim(r.dimension)}</span>
                            <span class="text-sm text-white whitespace-nowrap">${formatCurrency(r.fat_atual)}</span>
                            <span class="text-xs whitespace-nowrap text-right flex-shrink-0">${renderVarBadge(r.fat_atual, r.fat_trim)} vs Trim, ${renderVarBadge(r.fat_atual, r.fat_ant)} vs Ano</span>
                        </div>
                    `,
                      )
                      .join("")}
                 </div>
            </div>
      </div>
    `;
  }

  // --- Modal Ranking Logic ---
  let globalVendedoresData = [];
  let globalGeralData = [];
  let currentGeralFilter = 'Geral';
  let globalFilialData = [];
  let currentFilialFilter = 'Geral';
  let currentFilialSelected = null;

  // --- Filters Event Listeners ---
  function setupFilters() {
    const geralButtons = document.querySelectorAll('#presentation-geral-filters button');
    geralButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const filter = btn.getAttribute('data-filter');
        if (currentGeralFilter === filter) {
          currentGeralFilter = 'Geral'; // Toggle off
        } else {
          currentGeralFilter = filter;
        }

        // Update styling
        geralButtons.forEach(b => {
          b.classList.remove('bg-fuchsia-600', 'text-white', 'border-fuchsia-400');
          b.classList.add('bg-[#fc0100]/20', 'text-[#fc0100]', 'border-[#fc0100]/50');
        });
        if (currentGeralFilter !== 'Geral') {
             btn.classList.remove('bg-[#fc0100]/20', 'text-[#fc0100]', 'border-[#fc0100]/50');
             btn.classList.add('bg-fuchsia-600', 'text-white', 'border-fuchsia-400');
        }

        // Re-render
        renderGeral(globalGeralData);
      });
    });
    const filialButtons = document.querySelectorAll('#presentation-filial-filters button');
    filialButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const filter = btn.getAttribute('data-filter');
        if (currentFilialFilter === filter) {
          currentFilialFilter = 'Geral'; // Toggle off
        } else {
          currentFilialFilter = filter;
        }

        // Update styling
        filialButtons.forEach(b => {
          b.classList.remove('bg-fuchsia-600', 'text-white', 'border-fuchsia-400');
          b.classList.add('bg-white/5', 'text-slate-400');
        });
        if (currentFilialFilter !== 'Geral') {
             btn.classList.remove('bg-white/5', 'text-slate-400');
             btn.classList.add('bg-fuchsia-600', 'text-white', 'border-fuchsia-400');
        }

        // Re-render
        const select = document.getElementById("presentation-filial-select");
        if (select) {
          select.dispatchEvent(new Event('change'));
        }
      });
    });

    const categoriasButtons = document.querySelectorAll('#categorias-metric-filters button');
    categoriasButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const metric = btn.getAttribute('data-metric');

        categoriasButtons.forEach(b => {
          b.classList.remove('bg-[#fc0100]', 'text-white');
          b.classList.add('bg-transparent', 'text-slate-300', 'hover:bg-white/10');
        });

        btn.classList.remove('bg-transparent', 'text-slate-300', 'hover:bg-white/10');
        btn.classList.add('bg-[#fc0100]', 'text-white');

        if (typeof window.renderCategoriasDispute === 'function' && window.currentPresentationData) {
          window.renderCategoriasDispute(window.currentPresentationData, metric);
        }
      });
    });
  }

  // Helpers
  window.openRankingModal = openRankingModal;
  function openRankingModal(metric) {
    if (!globalVendedoresData || globalVendedoresData.length === 0) return;

    const modal = document.getElementById("ranking-modal");
    const backdrop = document.getElementById("ranking-modal-backdrop");
    const content = document.getElementById("ranking-modal-content");
    const title = document.getElementById("ranking-modal-title");
    const tbody = document.getElementById("ranking-modal-tbody");

    if (!modal || !backdrop || !content || !tbody) return;

    let titleText = "Ranking";
    let sortKeyAtual = "";
    let sortKeyTrim = "";
    let sortKeyAno = "";
    let isCurr = false;

    if (metric === "dev") {
      titleText = "Ranking de Devoluções";
      sortKeyAtual = "dev_atual";
      sortKeyTrim = "dev_trim";
      sortKeyAno = "dev_ant";
      isCurr = true;
    } else if (metric === "bon") {
      titleText = "Ranking de Bonificações";
      sortKeyAtual = "bon_atual";
      sortKeyTrim = "bon_trim";
      sortKeyAno = "bon_ant";
      isCurr = true;
    } else if (metric === "per") {
      titleText = "Ranking de Perdas";
      sortKeyAtual = "per_atual";
      sortKeyTrim = "per_trim";
      sortKeyAno = "per_ant";
      isCurr = true;
    }

    title.textContent = titleText;

    // Filter out rows with 0 or null values for the current metric to make it cleaner, or just sort them
    let data = [...globalVendedoresData];

    // Sort descending
    data.sort((a, b) => (b[sortKeyAtual] || 0) - (a[sortKeyAtual] || 0));

    // Render table
    tbody.innerHTML = data.map((v, idx) => {
        const valAtual = v[sortKeyAtual] || 0;
        const valTrim = v[sortKeyTrim] || 0;
        const valAno = v[sortKeyAno] || 0;

        if (valAtual === 0 && valTrim === 0 && valAno === 0) return ''; // Skip empty rows

        const fmt = isCurr ? formatCurrency : formatNumber;

        let medal = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white/10 text-xs font-bold text-slate-300">${idx + 1}</span>`;
        if (idx === 0) medal = `🥇`;
        if (idx === 1) medal = `🥈`;
        if (idx === 2) medal = `🥉`;

        return `
            <tr class="hover:bg-white/5 transition-colors">
                <td class="px-4 py-3 text-center">${medal}</td>
                <td class="px-4 py-3 font-medium text-white">
                    <div class="truncate max-w-[150px]" title="${v.vendedor}">${v.vendedor}</div>
                    <div class="text-[10px] text-slate-500">${v.supervisor_nome || "N/A"}</div>
                </td>
                <td class="px-4 py-3 font-semibold text-fuchsia-400">${fmt(valAtual)}</td>
                <td class="px-4 py-3">${renderVarBadge(valAtual, valTrim)}</td>
                <td class="px-4 py-3">${renderVarBadge(valAtual, valAno)}</td>
            </tr>
        `;
    }).join("");

    // Show modal
    modal.classList.remove("hidden");
    modal.classList.add("flex");

    // Trigger animation
    requestAnimationFrame(() => {
      backdrop.classList.remove("opacity-0");
      content.classList.remove("scale-95", "opacity-0");
      content.classList.add("scale-100", "opacity-100");
    });
  }

  window.closeRankingModal = closeRankingModal;
  function closeRankingModal() {
    const modal = document.getElementById("ranking-modal");
    const backdrop = document.getElementById("ranking-modal-backdrop");
    const content = document.getElementById("ranking-modal-content");

    if (!modal) return;

    backdrop.classList.add("opacity-0");
    content.classList.remove("scale-100", "opacity-100");
    content.classList.add("scale-95", "opacity-0");

    setTimeout(() => {
      modal.classList.add("hidden");
      modal.classList.remove("flex");
    }, 300);
  }
  function setupVendedores(vendedoresData, sellerTargets) {
    if (!vendedoresData) return;
    vendedoresData = vendedoresData.filter(isVendorRankingEligible);

    // Preload profile images to prevent delay when filtering
    const profileImages = [
      "src/assets/images/PRIME.png",
      "src/assets/images/AMERICANAS.png",
      "src/assets/images/SHARK.png",
      "src/assets/images/AGUIA.png"
    ];
    profileImages.forEach((src) => {
      const img = new Image();
      img.src = src;
    });

    const tabs = document.querySelectorAll("#top-vendedores-tabs button");
    const selectSup = document.getElementById(
      "top-vendedores-supervisor-filter",
    );
    const tbody = document.getElementById("presentation-vendedores-tbody");

    const selectedSup = selectSup.value;
    const activeTab = Array.from(tabs).find((btn) => btn.getAttribute("aria-pressed") === "true");
    const order = document.getElementById("top-vendedores-order");
    const orderControl = document.getElementById("top-vendedores-order-control");
    const thMeta = document.getElementById("top-vendedores-th-meta");

    const sups = [
      ...new Set(vendedoresData.map((v) => v.supervisor_nome).filter(Boolean)),
    ].sort();
    selectSup.replaceChildren(new Option("Todos", "ALL"), ...sups.map((s) => new Option(s, s)));

    let currentTab = activeTab?.getAttribute("data-tab") || "fat_geral";
    let currentSup = sups.includes(selectedSup) ? selectedSup : "ALL";
    selectSup.value = currentSup;
    const thAtual = document.getElementById("th-atual");
    const thAnt = document.getElementById("th-ant");
    const thTrim = document.getElementById("th-trim");

    const escapeRankingText = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
    );

    const renderTable = () => {
      if (currentTab.startsWith("fat_")) {
        if (thAtual) thAtual.textContent = "Fat. Atual";
        if (thAnt) thAnt.textContent = "Fat. Ano Ant.";
        if (thTrim) thTrim.textContent = "Fat. Trim Ant.";
      } else if (currentTab.startsWith("ton_")) {
        if (thAtual) thAtual.textContent = "Ton. Atual";
        if (thAnt) thAnt.textContent = "Ton. Ano Ant.";
        if (thTrim) thTrim.textContent = "Ton. Trim Ant.";
      } else if (currentTab.startsWith("pos_")) {
        if (thAtual) thAtual.textContent = "Pos. Atual";
        if (thAnt) thAnt.textContent = "Pos. Ano Ant.";
        if (thTrim) thTrim.textContent = "Pos. Trim Ant.";
      }

      const isCurr = currentTab.startsWith("fat_");
      const rankingMode = isCurr ? order.value : "actual";
      orderControl.classList.toggle("hidden", !isCurr);
      thMeta.classList.toggle("hidden", !isCurr);
      const top10 = rankClosingVendors(vendedoresData, currentTab, currentSup, rankingMode, sellerTargets);

      tbody.innerHTML = top10
        .map(({ row: v, key: sortKey, actual: valAtual, pct }, idx) => {
          let keyAntYear = sortKey.replace("_atual", "_ant");
          let keyAntTrim = sortKey.replace("_atual", "_trim");
          if (sortKey === "fat_atual") {
            keyAntYear = "fat_ant";
            keyAntTrim = "fat_trim";
          }

          const valYear = v[keyAntYear] || 0;
          const valTrim = v[keyAntTrim] || 0;

          const fmt = isCurr ? formatCurrency : formatNumber;

          let medal = `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white/10 text-xs font-bold text-slate-300">${idx + 1}</span>`;
          if (idx === 0) medal = `🥇`;
          if (idx === 1) medal = `🥈`;
          if (idx === 2) medal = `🥉`;

          return `
                    <tr class="hover:bg-white/5 transition-colors">
                        <td class="px-4 py-3 text-center">${medal}</td>
                        <td class="px-4 py-3 font-medium text-white">
                            <div class="truncate max-w-[150px]" title="${escapeRankingText(v.vendedor)}">${escapeRankingText(v.vendedor)}</div>
                            <div class="text-[10px] text-slate-500">${escapeRankingText(v.supervisor_nome || "N/A")}</div>
                        </td>
                        <td class="px-4 py-3 font-semibold text-fuchsia-400">${fmt(valAtual)}</td>
                        ${isCurr ? `<td class="px-4 py-3 text-slate-300 whitespace-nowrap">${pct === null ? '<span title="Sem meta de faturamento no recorte">—</span>' : pct.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + "%"}</td>` : ""}
                        <td class="px-4 py-3 text-slate-400">${fmt(valYear)}</td>
                        <td class="px-4 py-3 text-slate-400">${fmt(valTrim)}</td>
                        <td class="px-4 py-3">${renderVarBadge(valAtual, valYear)}</td>
                        <td class="px-4 py-3">${renderVarBadge(valAtual, valTrim)}</td>
                    </tr>
                `;
        })
        .join("");

      if (top10.length === 0)
        tbody.innerHTML = `<tr><td colspan="${isCurr ? 8 : 7}" class="px-4 py-4 text-center text-slate-500">${rankingMode === "target" ? "Nenhum vendedor com meta no recorte." : "Nenhum vendedor encontrado."}</td></tr>`;
    };

    const profileIcon = document.getElementById("top-vendedores-profile-icon");
    const profileFallback = document.getElementById("top-vendedores-profile-fallback");

    function updateProfileIcon(supName) {
      if (!profileIcon || !profileFallback) return;

      profileIcon.classList.remove("hidden");
      profileFallback.classList.add("hidden");

      if (supName === "ALL") {
        profileIcon.src = "src/assets/images/PRIME.png";
      } else if (supName && supName.includes("AMERICANAS")) {
        profileIcon.src = "src/assets/images/AMERICANAS.png";
      } else if (supName && supName.includes("TIAGO")) {
        profileIcon.src = "src/assets/images/SHARK.png";
      } else if (supName && (supName.includes("RÔMULO") || supName.includes("ROMULO"))) {
        profileIcon.src = "src/assets/images/AGUIA.png";
      } else {
        profileIcon.classList.add("hidden");
        profileFallback.classList.remove("hidden");
      }
    }

    selectSup.onchange = (e) => {
      currentSup = e.target.value;
      updateProfileIcon(currentSup);
      renderTable();
    };
    order.onchange = renderTable;

    // Initialize with default
    updateProfileIcon(currentSup);

    tabs.forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-tab") === currentTab ? "true" : "false");
      btn.onclick = () => {
        tabs.forEach((b) => {
          b.setAttribute("aria-pressed", b === btn ? "true" : "false");
          b.classList.remove(
            "bg-[#fc0100]/20",
            "text-[#fc0100]",
            "border-[#fc0100]/50",
          );
          b.classList.add("bg-white/5", "text-slate-400", "border-transparent");
        });
        btn.classList.add(
          "bg-[#fc0100]/20",
          "text-[#fc0100]",
          "border-[#fc0100]/50",
        );
        btn.classList.remove("bg-white/5", "text-slate-400");
        currentTab = btn.getAttribute("data-tab");
        renderTable();
      };
    });

    renderTable();
  }

  // --- UTILS ---
  function formatCurrency(val) {
    if (val === undefined || val === null) return "R$ 0,00";
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(val);
  }

  function formatPercent(val) {
    if (val === undefined || val === null) return "0%";
    return new Intl.NumberFormat("pt-BR", {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(val / 100);
  }

  function formatNumber(val) {
    if (val === undefined || val === null) return "0";
    return new Intl.NumberFormat("pt-BR", {
      maximumFractionDigits: 0,
    }).format(val);
  }

  function renderVarBadge(atual, anterior) {
    if (!anterior || anterior === 0) {
      return atual > 0
        ? `<span class="text-emerald-400 font-medium">↑ +100%</span>`
        : `<span class="text-slate-500">-</span>`;
    }
    const varPct = ((atual - anterior) / Math.abs(anterior)) * 100;
    const fmt = formatPercent(Math.abs(varPct));
    if (varPct > 0)
      return `<span class="text-emerald-400 font-medium">↑ ${fmt}</span>`;
    if (varPct < 0)
      return `<span class="text-red-400 font-medium">↓ ${fmt}</span>`;
    return `<span class="text-slate-400 font-medium">0%</span>`;
  }

  // --- AI LOGIC ---
  async function generateAiAnalysis(ano, mes) {
    const { data, error } = await supabase.functions.invoke('presentation-analysis', {
      body: { ano, mes }
    });
    if (error || !data?.analysis) {
      console.warn('Análise automática temporariamente indisponível.');
      return 'Não foi possível gerar a análise automática. Verifique sua sessão e tente novamente.';
    }
    return data.analysis;
  }

  // --- DOCX DOWNLOAD ---
  btnDownload.addEventListener("click", async () => {
    if (!window.docx || !aiAnalysisText) return;
    try {
      const { Document, Packer, Paragraph, TextRun } = window.docx;

      const paragraphs = aiAnalysisText
        .split("\n")
        .filter((p) => p.trim() !== "")
        .map((text) => {
          return new Paragraph({
            children: [new TextRun({ text: text, size: 24 })],
            spacing: { after: 200 },
          });
        });

      const doc = new Document({
        sections: [
          {
            properties: {},
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: "Resumo Executivo - Fechamento Comercial",
                    bold: true,
                    size: 32,
                  }),
                ],
                spacing: { after: 400 },
              }),
              ...paragraphs,
            ],
          },
        ],
      });

      const blob = await Packer.toBlob(doc);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "Analise_Fechamento.docx";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error(e);
      alert("Erro ao gerar arquivo Word.");
    }
  });

  // START
  setupFilters();
  loadData();
});


  // --- Loja Perfeita Slide Logic ---
  let lpSlideChartInstance = null;
  let lpSlidePeriod = {};
  let lpSlideRequest = 0;
  let lpSlideReload = null;
  let lpSlideCombinations = [];
  let lpSlideOptionsPeriod = null;
  let lpSlideCascade = null;
  const lpEscape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  window.initLojaPerfeitaSlide = async function(ano, mes) {
    const currentAno = ano ? parseInt(ano, 10) : new Date().getFullYear();
    const currentMes = mes ? parseInt(mes, 10) : new Date().getMonth() + 1;

    const selectFilial = document.getElementById("lp-slide-filial");
    const selectSupervisor = document.getElementById("lp-slide-supervisor");
    const selectCocoordenador = document.getElementById("lp-slide-cocoordenador");
    const selectVendedor = document.getElementById("lp-slide-vendedor");
    const selectRede = document.getElementById("lp-slide-rede");
    const selectCidade = document.getElementById("lp-slide-cidade");
    const selectPesquisador = document.getElementById("lp-slide-pesquisador");
    const inputCliente = document.getElementById("lp-slide-cliente");
    const btnReset = document.getElementById("lp-slide-reset-btn");

    const loadingDiv = document.getElementById("lp-slide-loading");
    const contentDiv = document.getElementById("lp-slide-content");

    if (!selectFilial || !loadingDiv) return;

    lpSlidePeriod = { ano: currentAno, mes: currentMes };
    const lpSelects = [[selectFilial,'filiais','Filial'],[selectSupervisor,'supervisores','Supervisor'],[selectCocoordenador,'cocoordenadores','Co-coordenador'],[selectVendedor,'vendedores','Vendedor'],[selectRede,'redes','Rede'],[selectCidade,'cidades','Cidade'],[selectPesquisador,'pesquisadores','Pesquisador']];
    const periodKey = () => `${lpSlidePeriod.ano}-${lpSlidePeriod.mes}`;
    function applyLpCascade(changed) {
      const before = Object.fromEntries(lpSelects.map(([el,key]) => [key,el.value]));
      const {selected,options} = cascadeFilters(lpSlideCombinations,before,changed);
      for (const [el,key,label] of lpSelects) {
        el.innerHTML = `<option value="">${label}: ${['filiais','cidades'].includes(key) ? 'Todas' : 'Todos'}</option>` + options[key].map(v => `<option value="${lpEscape(v)}">${lpEscape(v)}</option>`).join('');
        el.value = selected[key] || '';
      }
      return lpSelects.some(([el,key]) => el.value !== before[key]);
    }
    function populateLpFilters(options) {
      lpSlideCombinations = options?.combinations || [];
      lpSlideOptionsPeriod = periodKey();
      return applyLpCascade();
    }
    lpSlideCascade = applyLpCascade;

    // 2. Fetch and render data function
    async function fetchAndRenderLpData() {
      const request = ++lpSlideRequest;
      loadingDiv.classList.remove("hidden");
      loadingDiv.classList.add("flex");
      if (contentDiv) contentDiv.classList.add("opacity-50");

      const getSelectValue = (el) => el && el.value ? [el.value] : null;

      const rpcFilters = {
        p_filial: getSelectValue(selectFilial),
        p_supervisor: getSelectValue(selectSupervisor),
        p_cocoordenador: getSelectValue(selectCocoordenador),
        p_vendedor: getSelectValue(selectVendedor),
        p_rede: getSelectValue(selectRede),
        p_cidade: getSelectValue(selectCidade),
        p_pesquisador: getSelectValue(selectPesquisador),
        p_codcli: inputCliente && inputCliente.value.trim() ? inputCliente.value.trim() : null,
        p_ano: lpSlidePeriod.ano,
        p_mes: lpSlidePeriod.mes
      };

      try {
        const { data, error } = await supabase.rpc("get_loja_perfeita_closing_data_v2", rpcFilters);

        if (request !== lpSlideRequest) return;
        if (error) {
          console.error("Erro ao buscar dados do slide Loja Perfeita:", error);
          return;
        }

        if (data) {
          const selectionChanged = populateLpFilters(data.filter_options);
          if (selectionChanged) { await fetchAndRenderLpData(); return; }
          renderLpRanking(data.researcher_ranking);
          renderLpKPIs(data.kpis);
          renderLpChart(data.chart_data);
          renderLpTable(data.clients);
        }
      } catch (err) {
        console.error("Exceção ao buscar dados Loja Perfeita slide:", err);
      } finally {
        if (request !== lpSlideRequest) return;
        loadingDiv.classList.add("hidden");
        loadingDiv.classList.remove("flex");
        if (contentDiv) contentDiv.classList.remove("opacity-50");
      }
    }

    function renderLpRanking(rows = []) {
      const tbody = document.getElementById('lp-slide-ranking-tbody');
      if (!tbody) return;
      tbody.innerHTML = rows.length ? rows.map((r,i) => `<tr><td>${i+1}</td><td title="${lpEscape(r.researcher)}">${lpEscape(r.researcher)}</td><td>${Number(r.clients).toLocaleString('pt-BR')}</td><td>${Number(r.avg_score).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})}</td></tr>`).join('') : '<tr><td colspan="4">Nenhum pesquisador neste período.</td></tr>';
    }
    lpSlideReload = fetchAndRenderLpData;
    // 3. KPI Render
    function renderLpKPIs(kpis) {
      const elNota = document.getElementById("lp-slide-kpi-nota");
      const elAuditorias = document.getElementById("lp-slide-kpi-auditorias");
      const elPerfeitas = document.getElementById("lp-slide-kpi-perfeitas");

      const elAuditoriasMeta = document.getElementById("lp-slide-kpi-auditorias-meta");
      const elPerfeitasMeta = document.getElementById("lp-slide-kpi-perfeitas-meta");
      const elPerfeitasCount = document.getElementById("lp-slide-kpi-perfeitas-count");
      const fmt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
      const percentage = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      const auditCount = Number(kpis?.total_audits) || 0;
      const perfectCount = Number(kpis?.perfect_stores) || 0;
      const attainment = (value, target) => {
        if (target == null || !Number.isFinite(Number(target))) return 'Meta: — · Atingido: —';
        const meta = Number(target);
        return `Meta: ${fmt.format(meta)} · Atingido: ${meta > 0 ? percentage.format(value * 100 / meta) + '%' : '—'}`;
      };

      if (elNota) elNota.textContent = kpis?.avg_score != null ? Number(kpis.avg_score).toFixed(1) : "0.0";
      if (elAuditorias) elAuditorias.textContent = fmt.format(auditCount);
      if (elPerfeitas) elPerfeitas.textContent = fmt.format(perfectCount);
      if (elAuditoriasMeta) elAuditoriasMeta.textContent = attainment(auditCount, kpis?.audits_target);
      if (elPerfeitasMeta) elPerfeitasMeta.textContent = attainment(perfectCount, kpis?.perfect_target);
      if (elPerfeitasCount) elPerfeitasCount.textContent = `${auditCount > 0 ? percentage.format(perfectCount * 100 / auditCount) + '%' : '—'} dos auditados com nota ≥ 80`;
    }

    // 4. Chart Render
    function renderLpChart(chartData) {
      const canvas = document.getElementById("lpSlideChart");
      if (!canvas) return;

      const ctx = canvas.getContext("2d");
      if (lpSlideChartInstance) {
        lpSlideChartInstance.destroy();
      }

      const monthsPT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
      let maxMonth = 0;
      if (chartData && chartData.length > 0) {
        chartData.forEach(d => { if (d.mes > maxMonth) maxMonth = d.mes; });
      }
      const displayMonths = maxMonth > 0 ? maxMonth : 12;
      const labels = monthsPT.slice(0, displayMonths);

      const scoreData = new Array(displayMonths).fill(null);
      const auditsData = new Array(displayMonths).fill(null);

      if (chartData && chartData.length > 0) {
        chartData.forEach(row => {
          const mIdx = row.mes - 1;
          if (mIdx >= 0 && mIdx < displayMonths) {
            scoreData[mIdx] = row.avg_score != null ? Number(row.avg_score) : 0;
            auditsData[mIdx] = row.total_audits || 0;
          }
        });
      }

      lpSlideChartInstance = new Chart(ctx, {
        type: "line",
        data: {
          labels: labels,
          datasets: [
            {
              label: "Nota Média",
              data: scoreData,
              borderColor: "#d946ef",
              backgroundColor: "rgba(217, 70, 239, 0.15)",
              fill: true,
              tension: 0.3,
              borderWidth: 3,
              pointBackgroundColor: "#d946ef",
              pointRadius: 4,
              yAxisID: "y"
            },
            {
              label: "Auditorias",
              data: auditsData,
              borderColor: "#a855f7",
              backgroundColor: "#a855f7",
              type: "bar",
              borderRadius: 4,
              barThickness: 16,
              yAxisID: "y1"
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            mode: "index",
            intersect: false
          },
          plugins: {
            legend: {
              labels: { color: "#cbd5e1", font: { size: 11 } }
            },
            tooltip: {
              callbacks: {
                label: (context) => {
                  if (context.dataset.label === "Nota Média") {
                    return `Nota Média: ${context.raw ? context.raw.toFixed(1) : 0}`;
                  }
                  return `Auditorias: ${context.raw || 0}`;
                }
              }
            },
            datalabels: { display: false }
          },
          scales: {
            x: {
              ticks: { color: "#94a3b8", font: { size: 10 } },
              grid: { display: false }
            },
            y: {
              type: "linear",
              display: true,
              position: "left",
              min: 0,
              max: 100,
              ticks: { color: "#94a3b8", font: { size: 10 } },
              grid: { color: "rgba(255, 255, 255, 0.05)" }
            },
            y1: {
              type: "linear",
              display: true,
              position: "right",
              grid: { drawOnChartArea: false },
              ticks: { color: "#a855f7", font: { size: 10 } }
            }
          }
        }
      });
    }

    // 5. Table Render
    function renderLpTable(clients) {
      const tbody = document.getElementById("lp-slide-tbody");
      const countEl = document.getElementById("lp-slide-table-count");

      if (!tbody) return;

      if (!clients || clients.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="px-2 py-4 text-center text-slate-500">Nenhum registro encontrado.</td></tr>`;
        if (countEl) countEl.textContent = "0 registros";
        return;
      }

      if (countEl) countEl.textContent = `${clients.length} ${clients.length === 1 ? 'cliente' : 'clientes'}`;

      tbody.innerHTML = clients.map(client => {
        const clientName = client.client_name || client.cliente || 'N/A';
        const codcli = client.codcli || '';
        const filial = client.filial || '-';
        const supervisor = client.supervisor || '-';
        const vendedor = client.vendedor || '-';
        const rede = client.rede || '-';
        const cidade = client.city || client.cidade || '-';
        const avgScore = client.score != null ? Number(client.score) : (client.avg_score != null ? Number(client.avg_score) : 0);
        const isPerfect = avgScore >= 80;

        const scoreBadge = isPerfect
          ? `<span class="inline-block px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">${avgScore.toFixed(1)}</span>`
          : `<span class="inline-block px-2 py-0.5 rounded text-[11px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/40">${avgScore.toFixed(1)}</span>`;

        const statusBadge = isPerfect
          ? `<span class="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-300">Loja Perfeita</span>`
          : `<span class="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-300">Abaixo da Meta</span>`;

        return `
          <tr class="hover:bg-white/5 transition-colors">
            <td class="px-2 py-2 font-medium text-white">
              <div class="truncate max-w-[160px]" title="${clientName}">${clientName}</div>
              <div class="text-[10px] text-slate-500">${codcli}</div>
            </td>
            <td class="px-2 py-2 text-slate-300 text-[11px]">${filial}</td>
            <td class="px-2 py-2 text-slate-300 text-[11px]">${supervisor}</td>
            <td class="px-2 py-2 text-slate-300 text-[11px]">${vendedor}</td>
            <td class="px-2 py-2 text-slate-300 text-[11px]">${rede}</td>
            <td class="px-2 py-2 text-slate-300 text-[11px]">${cidade}</td>
            <td class="px-2 py-2 text-center">${scoreBadge}</td>
            <td class="px-2 py-2 text-center">${statusBadge}</td>
          </tr>
        `;
      }).join("");
    }

    // 6. Setup event handlers (only attach once if not already initialized)
    if (!selectFilial.dataset.lpBound) {
      selectFilial.dataset.lpBound = "true";

      const handleFilterChange = event => {
        if (lpSlideOptionsPeriod === `${lpSlidePeriod.ano}-${lpSlidePeriod.mes}`) {
          const key = lpSelects.find(([el]) => el === event?.target)?.[1];
          lpSlideCascade?.(key);
        }
        return lpSlideReload?.();
      };

      selectFilial.addEventListener("change", handleFilterChange);
      selectSupervisor.addEventListener("change", handleFilterChange);
      selectCocoordenador.addEventListener("change", handleFilterChange);
      selectVendedor.addEventListener("change", handleFilterChange);
      selectRede.addEventListener("change", handleFilterChange);
      selectCidade.addEventListener("change", handleFilterChange);
      selectPesquisador.addEventListener("change", handleFilterChange);

      let clientDebounceTimer;
      if (inputCliente) {
        inputCliente.addEventListener("input", () => {
          clearTimeout(clientDebounceTimer);
          clientDebounceTimer = setTimeout(handleFilterChange, 400);
        });
      }

      if (btnReset) {
        btnReset.addEventListener("click", () => {
          selectFilial.value = "";
          selectSupervisor.value = "";
          selectCocoordenador.value = "";
          selectVendedor.value = "";
          selectRede.value = "";
          selectCidade.value = "";
          selectPesquisador.value = "";
          if (inputCliente) inputCliente.value = "";
          lpSlideReload?.();
        });
      }
    }

    // Initial load
    await fetchAndRenderLpData();
  };





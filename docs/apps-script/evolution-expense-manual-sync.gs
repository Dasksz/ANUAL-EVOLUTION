/** Acionador separado: verifica pedidos manuais, sem alterar os horários automáticos. */
function processarPedidoManualGastosEvolucao() {
  const id = rpcPedidoManualGastosEvolucao_('claim_evolution_expense_sync', {});
  if (!id) return;
  let sucesso = false;
  try {
    sincronizarGastosEvolucao();
    sucesso = true;
  } finally {
    rpcPedidoManualGastosEvolucao_('finish_evolution_expense_sync', {
      p_id: id, p_success: sucesso
    });
  }
}

function rpcPedidoManualGastosEvolucao_(funcao, argumentos) {
  const chave = PropertiesService.getScriptProperties().getProperty('chave_supabase')?.trim();
  if (!chave) throw new Error('Chave do Supabase não configurada.');
  const headers = { apikey: chave };
  if (chave.startsWith('eyJ')) headers.Authorization = 'Bearer ' + chave;
  const resposta = UrlFetchApp.fetch(
    'https://vawrdqreibhlfsfvxbpv.supabase.co/rest/v1/rpc/' + funcao, {
      method: 'post',
      contentType: 'application/json',
      headers,
      payload: JSON.stringify(argumentos),
      followRedirects: false,
      muteHttpExceptions: true
    }
  );
  const status = resposta.getResponseCode();
  if (status < 200 || status >= 300) throw new Error('Pedido de gastos: HTTP ' + status);
  const corpo = resposta.getContentText();
  return corpo ? JSON.parse(corpo) : null;
}


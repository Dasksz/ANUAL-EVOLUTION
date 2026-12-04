// A statement timeout is transient; do not retry invalid periods or permission errors.
const isStatementTimeout = error => error?.code === '57014'
  || /statement timeout/i.test(error?.message || '');

export async function loadClosingData(rpc, period, onRetry = () => {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const { data, error } = await rpc('get_closing_presentation_data', period);
      if (error) throw error;
      if (!data || Object.keys(data).length === 0) {
        throw new Error('Nenhum dado encontrado no banco.');
      }
      return data;
    } catch (error) {
      if (attempt !== 0 || !isStatementTimeout(error)) throw error;
      onRetry();
    }
  }
}

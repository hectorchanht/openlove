// The clock of the daily reminder: every minute it tells the site to send what is due. It has no key and no database.
// A Pages Function cannot run on a schedule, so this is a Worker of its own. If it stops, GET /api/reminder says
// `ready: false` after ten minutes, and .github/workflows/reminder.yml goes red within the hour.
export default {
  async scheduled(event, env) {
    for (let round = 0; round < 20; round++) {
      const res = await fetch(env.SITE + '/api/reminder/tick', { method: 'POST', signal: AbortSignal.timeout(30e3) });
      if (!res.ok) throw new Error(`${env.SITE} answered ${res.status}`);
      if (!(await res.json()).more) return;
    }
  },
};

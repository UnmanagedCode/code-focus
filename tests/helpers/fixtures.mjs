// Instance builders and hostile strings shared by the tests.
let n = 0;
export function inst(over = {}) {
  n += 1;
  return {
    id: `i${n}`, sessionId: `s${n}`, project: 'proj', status: 'idle', displayStatus: null,
    conducted: false, awaitingWake: false, waitingOnJob: false, awaitingUser: null, awaitingUserSource: null,
    displayLabel: `label ${n}`, turnEndSeq: 0, viewedSeq: 0, lastResponseAt: null, createdAt: 1000 + n,
    ...over,
  };
}
export const conductor = (over = {}) => inst({ project: '.conduct', ...over });
export const EVIL = ['<img src=x onerror=alert(1)>', '"><script>x</script>', 'javascript:alert(1)'];

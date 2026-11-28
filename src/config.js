// Environment → config. The one place process.env is read.

export const DEFAULT_PORT = 7310;

export function resolveConfig(env) {
  const dataDir = env.CONDUCTOR_PLUGIN_DATA_DIR;
  if (!dataDir) throw new Error('CONDUCTOR_PLUGIN_DATA_DIR is not set: export the absolute plugin data directory');
  return {
    dataDir,
    conductorUrl: env.CONDUCTOR_URL ?? '',
    port: Number(env.PORT) || DEFAULT_PORT,
  };
}

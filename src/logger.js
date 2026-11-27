// One JSON object per line, so logs are easy to search (docker compose logs | grep <jobId>).
function write(level, message, fields = {}) {
  const line = { time: new Date().toISOString(), level, message, ...fields };
  (level === "error" ? console.error : console.log)(JSON.stringify(line));
}

export const logger = {
  info: (message, fields) => write("info", message, fields),
  warn: (message, fields) => write("warn", message, fields),
  error: (message, fields) => write("error", message, fields),
};

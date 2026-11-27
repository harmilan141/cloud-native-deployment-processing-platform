// Where uploaded CSVs and results live: a local folder (laptop) or S3 (AWS).
import { createLocalStorage } from "./local.js";
import { createS3Storage } from "./s3.js";

export function createStorage(config) {
  return config.storage === "s3" ? createS3Storage(config) : createLocalStorage(config);
}

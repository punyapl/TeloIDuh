const DEFAULT_API_BASE_URL = "/api";

export const API_BASE_URL =
    __API_URL__.trim().replace(/\/+$/, "") || DEFAULT_API_BASE_URL;

export const buildApiUrl = (path: string): string =>
    `${API_BASE_URL}/${path.replace(/^\/+/, "")}`;

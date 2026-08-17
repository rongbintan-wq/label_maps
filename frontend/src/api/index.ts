import axios from "axios";

const http = axios.create({ baseURL: "/" });

// 请求拦截：注入 JWT
http.interceptors.request.use((cfg) => {
  const t = localStorage.getItem("lm_token");
  if (t) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});

type Geometry =
  | { type: "Point"; lng: number; lat: number }
  | { type: "LineString"; path: [number, number][] }
  | { type: "Polygon"; path: [number, number][] }
  | { type: "Circle"; center: [number, number]; radius: number };

export interface Item {
  id: number;
  type: "marker" | "route" | "polygon" | "circle" | "measure" | "area";
  name: string | null;
  note: string | null;
  geometry: Geometry | string;
  images: string[];
  folder_id: number | null;
  is_track: boolean;
}

export const api = {
  wechatLogin: (code: string) => http.post("/auth/wechat/login", { code }),
  devLogin: () => http.get("/auth/dev/login"),
  uploadImage: (file: File, onProgress?: (p: number) => void) => {
    const fd = new FormData();
    fd.append("file", file);
    return http.post<{ url: string }>("/api/items/upload", fd, {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: (e) =>
        onProgress?.(e.total ? Math.round((e.loaded / e.total) * 100) : 0),
    });
  },
  listItems: () => http.get<Item[]>("/api/items"),
  createItem: (p: Partial<Item>) => http.post("/api/items", p),
  updateItem: (id: number, p: Partial<Item>) => http.put(`/api/items/${id}`, p),
  deleteItem: (id: number) => http.delete(`/api/items/${id}`),
  batchMove: (p: {
    ids: number[];
    folder_id?: number | null;
    delta?: { dlng: number; dlat: number };
  }) => http.post("/api/items/batch/move", p),
  batchDelete: (ids: number[]) => http.post("/api/items/batch/delete", { ids }),
  folderTree: () => http.get("/api/items/folders/tree"),
  createFolder: (name: string, parentId?: number | null) =>
    http.post("/api/items/folders", { name, parent_id: parentId ?? null }),
  deleteFolder: (id: number) => http.delete(`/api/items/folders/${id}`),
  createShare: (itemIds: number[], title?: string) =>
    http.post("/api/share", { item_ids: itemIds, title }),
  getShare: (token: string) => http.get(`/api/share/${token}`),
};

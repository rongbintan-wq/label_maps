// 标注类型（与 demo 对齐：标记/路线/多边形/圆形/测距/测面）
export type AnnotationType = "marker" | "route" | "polygon" | "circle" | "measure" | "area";

export interface FolderNode {
  id: number;
  name: string;
  expanded: boolean;
  hidden: boolean;
  children: FolderNode[];
  count: number;
}

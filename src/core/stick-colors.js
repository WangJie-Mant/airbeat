/** 命中亮色按应用分配的鼓槌编号区分：1 号蓝色，2 号红色。 */
export const STICK_HIT_COLORS = Object.freeze({
  1: "#3b9cff",
  2: "#ff4d5e",
});

/** 未知槌号返回 null，由界面保留该乐器原本的主题色。 */
export function stickHitColor(stickId) {
  return STICK_HIT_COLORS[Number(stickId)] ?? null;
}

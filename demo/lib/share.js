/* ============================================================
 * share.js — 分享数据编解码（base64 + JSON，浏览器 + Node 共用）
 * ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Share = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {

  /**
   * 编码「标注 + 分组」payload 为 base64 字符串
   * @param {{items:Array, folders?:Array}} payload
   * @returns {string}
   */
  function encodePayload(payload) {
    const json = JSON.stringify({
      items: (payload && payload.items) || [],
      folders: (payload && payload.folders) || [],
      _v: 1,
    });
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  /**
   * 解码 base64 为 { items, folders }
   * @param {string} b64
   * @returns {{items:Array, folders:Array}}
   * @throws {Error} 数据非法时抛错
   */
  function decodePayload(b64) {
    if (!b64) throw new Error("empty share data");
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    const data = JSON.parse(json);
    const items = (data && data.items) || [];
    if (!Array.isArray(items)) throw new Error("invalid items");
    const folders = (data && data.folders) || [];
    return { items, folders: Array.isArray(folders) ? folders : [] };
  }

  /**
   * 编码（兼容旧调用：直接传 items 数组）
   * @param {Array|{items:Array,folders?:Array}} obj
   * @returns {string}
   */
  function encode(obj) {
    if (Array.isArray(obj)) return encodePayload({ items: obj, folders: [] });
    return encodePayload(obj || {});
  }

  /**
   * 解码为标注列表（兼容旧逻辑，仅返回 items）
   * @param {string} b64
   * @returns {Array}
   */
  function decode(b64) {
    return decodePayload(b64).items;
  }

  return { encode, decode, encodePayload, decodePayload };
});

// ============================================================
// VERSÃO ÚNICA DA META GRAPH API
// Antes havia v21.0 (publish/refresh) e v22.0 (insights) espalhados —
// quando a Meta aposentasse a versão antiga, a publicação quebraria
// PRIMEIRO enquanto insights seguiam funcionando (diagnóstico confuso).
// Toda chamada à Graph API DEVE importar daqui.
// ============================================================

export const META_API_VERSION = "v22.0";

export const META_GRAPH_BASE = `https://graph.facebook.com/${META_API_VERSION}`;

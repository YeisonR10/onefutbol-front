/**
 * Centralized HTTP Client using native fetch.
 * Handles JWT token injection, 401 redirection, and backend error extraction.
 */

const BASE_URL = ''; // Relative path leverages Vite proxy to http://localhost:8181

async function request(endpoint, options = {}) {
  const url = endpoint.startsWith('http') ? endpoint : `${BASE_URL}${endpoint}`;
  const token = localStorage.getItem('token');

  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (token) {
    headers['Authorization'] = 'Bearer ' + token;
  }

  const config = {
    credentials: 'include',
    ...options,
    headers,
  };

  const isFormData = typeof FormData !== 'undefined' && config.body instanceof FormData;
  if (isFormData) {
    delete headers['Content-Type'];
    delete headers['content-type'];
  }

  if (config.body && typeof config.body === 'object' && !isFormData) {
    config.body = JSON.stringify(config.body);
  }

  try {
    const response = await fetch(url, config);

    // Handle 401 Unauthorized
    if (response.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
      throw new Error('Sesión expirada o no autorizada. Por favor inicie sesión.');
    }

    // Handle 204 No Content
    if (response.status === 204) {
      return null;
    }

    // Parse JSON or text
    const contentType = response.headers.get('content-type') || '';
    let data = null;
    if (contentType.includes('application/json')) {
      data = await response.json().catch(() => null);
    } else {
      const text = await response.text().catch(() => null);
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
    }

    // Handle 202 Accepted (Two-Factor Authentication required)
    if (response.status === 202) {
      const challengeId = response.headers.get('X-2FA-Challenge-Id');
      return {
        requires2FA: true,
        challengeId,
        ...(typeof data === 'object' && data !== null ? data : {}),
      };
    }

    if (!response.ok) {
      let errorMsg = 'Error en la solicitud';
      if (data) {
        if (typeof data === 'string') {
          errorMsg = data;
        } else if (data.message) {
          errorMsg = data.message;
        } else if (data.error) {
          errorMsg = data.error;
        } else if (typeof data === 'object') {
          // Spring Boot validation errors format: { fieldName: "validation message" }
          const fieldErrors = Object.entries(data)
            .map(([field, msg]) => `${field}: ${msg}`)
            .join(' | ');
          errorMsg = fieldErrors || `Error HTTP ${response.status}`;
        }
      } else {
        errorMsg = response.statusText || `Error HTTP ${response.status}`;
      }
      throw new Error(errorMsg);
    }

    return data;
  } catch (error) {
    if (error.name === 'TypeError' && error.message.includes('fetch')) {
      throw new Error('No se pudo conectar con el servidor backend (http://localhost:8181). Verifique que esté en ejecución.');
    }
    throw error;
  }
}

export const client = {
  get: (endpoint, options) => request(endpoint, { ...options, method: 'GET' }),
  post: (endpoint, body, options) => request(endpoint, { ...options, method: 'POST', body }),
  put: (endpoint, body, options) => request(endpoint, { ...options, method: 'PUT', body }),
  patch: (endpoint, body, options) => request(endpoint, { ...options, method: 'PATCH', body }),
  delete: (endpoint, options) => request(endpoint, { ...options, method: 'DELETE' }),
};

/* Specific API Services */
export const authApi = {
  login: (credentials) => client.post('/api/auth/login', credentials),
  createOAuthState: (provider) => client.post(`/api/auth/oauth/${provider}/state`, {}),
  exchangeOAuthCode: (provider, data) => client.post(`/api/auth/oauth/${provider}`, data),
  verify2FA: (data, challengeId) =>
    client.post('/api/auth/2fa/verify', data, {
      headers: challengeId ? { 'X-2FA-Challenge-Id': challengeId } : {},
    }),
  register: (userData) => client.post('/api/auth/register', userData),
  forgotPassword: (email) => client.post('/api/auth/forgot-password', { email }),
  verifyResetCode: (email, code) => client.post('/api/auth/reset-password/verify', { email, code }),
  confirmResetPassword: (resetToken, newPassword) =>
    client.post('/api/auth/reset-password/confirm', { resetToken, newPassword }),
};

export const registroPerfilesApi = {
  getStatus: () => client.get('/api/perfiles/me/status'),
  register: (profileData) => client.post('/api/perfiles/registro', profileData),
};

export const usersApi = {
  getOwn: () => client.get('/api/users/me'),
  updateOwn: (data) => client.put('/api/users/me', data),
  getAll: () => client.get('/api/users'),
  getWithoutRoles: () => client.get('/api/users/without-roles'),
  getById: (id) => client.get(`/api/users/${id}`),
  getDetail: (id) => client.get(`/api/users/${id}/detail`),
  getWithRoles: (id) => client.get(`/api/users/${id}/detail-with-roles`),
  getWithSessions: (id) => client.get(`/api/users/${id}/detail-with-sessions`),
  create: (data) => client.post('/api/users', data),
  update: (id, data) => client.put(`/api/users/${id}`, data),
  delete: (id) => client.delete(`/api/users/${id}`),
  deactivate: (id) => client.patch(`/api/users/${id}/deactivate`),
  activate: (id) => client.patch(`/api/users/${id}/activate`),
  activate2FA: (id) => client.patch(`/api/users/${id}/2fa/activate`),
  deactivate2FA: (id) => client.patch(`/api/users/${id}/2fa/desactivate`),
  updateOwnTwoFA: (enabled) => client.put('/api/users/me/2fa', { enabled }),
};

export const profileApi = {
  getOwn: () => client.get('/api/users/me/profile'),
  saveOwn: (data) => client.put('/api/users/me/profile', data),
  getByUserId: (userId) => client.get(`/api/users/${userId}/profile`),
  create: (userId, data) => client.post(`/api/users/${userId}/profile`, data),
  update: (userId, data) => client.put(`/api/users/${userId}/profile`, data),
  delete: (userId) => client.delete(`/api/users/${userId}/profile`),
};

export const rolesApi = {
  getAll: () => client.get('/api/roles'),
  getById: (id) => client.get(`/api/roles/${id}`),
  getWithPermissions: (id) => client.get(`/api/roles/${id}/detail-with-permissions`),
  create: (data) => client.post('/api/roles', data),
  update: (id, data) => client.put(`/api/roles/${id}`, data),
  delete: (id) => client.delete(`/api/roles/${id}`),
};

function normalizePermissionMethod(permission) {
  const url = permission.url?.replace(/\/+$/, '');
  if (/\/[^/]+\/2fa\/(?:activate|desactivate)$/i.test(url || '')) {
    return { ...permission, method: 'PATCH' };
  }
  return permission;
}

export const permissionsApi = {
  getAll: async () => {
    const permissions = await client.get('/api/permissions');
    return (permissions || []).map(normalizePermissionMethod);
  },
  getById: (id) => client.get(`/api/permissions/${id}`),
  create: (data) => client.post('/api/permissions', data),
  update: (id, data) => client.put(`/api/permissions/${id}`, data),
  delete: (id) => client.delete(`/api/permissions/${id}`),
};

export const rolePermissionsApi = {
  getAll: () => client.get('/api/role-permissions'),
  assign: (data) => client.post('/api/role-permissions', data),
  getByRoleId: (roleId) => client.get(`/api/role-permissions/roles/${roleId}`),
  getByPermissionId: (permId) => client.get(`/api/role-permissions/permissions/${permId}`),
  remove: (roleId, permissionId) => client.delete(`/api/role-permissions/${roleId}/${permissionId}`),
};

export const userRolesApi = {
  getAll: () => client.get('/api/user-roles'),
  assign: (data) => client.post('/api/user-roles', data),
  getByUserId: (userId) => client.get(`/api/user-roles/users/${userId}`),
  getByRoleId: (roleId) => client.get(`/api/user-roles/roles/${roleId}`),
  remove: (userId, roleId) => client.delete(`/api/user-roles/${userId}/${roleId}`),
};

export const sessionsApi = {
  getByUserId: (userId) => client.get(`/api/users/${userId}/sessions`),
  create: (userId, data) => client.post(`/api/users/${userId}/sessions`, data),
  getById: (userId, sessionId) => client.get(`/api/users/${userId}/sessions/${sessionId}`),
  update: (userId, sessionId, data) => client.put(`/api/users/${userId}/sessions/${sessionId}`, data),
  delete: (userId, sessionId) => client.delete(`/api/users/${userId}/sessions/${sessionId}`),
};

export const deportesApi = {
  getAll: () => client.get('/api/deportes'),
  getById: (id) => client.get(`/api/deportes/${id}`),
  getSubdeportes: (id) => client.get(`/api/deportes/${id}/subdeportes`),
  getEquipos: (id) => client.get(`/api/deportes/${id}/equipos`),
  create: (data) => client.post('/api/deportes', data),
  update: (id, data) => client.patch(`/api/deportes/${id}`, data),
  delete: (id) => client.delete(`/api/deportes/${id}`),
};

export const equiposApi = {
  getAll: () => client.get('/api/equipos'),
  getById: (id) => client.get(`/api/equipos/${id}`),
  getDeportes: (id) => client.get(`/api/equipos/${id}/deportes`),
  getJugadores: (id) => client.get(`/api/equipos/${id}/jugadores`),
  getAficionados: (id) => client.get(`/api/equipos/${id}/aficionados`),
  create: (data) => client.post('/api/equipos', data),
  update: (id, data) => client.patch(`/api/equipos/${id}`, data),
  delete: (id) => client.delete(`/api/equipos/${id}`),
};

export const jugadoresApi = {
  getAll: () => client.get('/api/jugadores'),
  getById: (id) => client.get(`/api/jugadores/${id}`),
  getEquipos: (id) => client.get(`/api/jugadores/${id}/equipos`),
  getHabilidades: (id) => client.get(`/api/jugadores/${id}/habilidades`),
  getPerfil: (id) => client.get(`/api/jugadores/${id}/perfil`),
  create: (data) => client.post('/api/jugadores', data),
  update: (id, data) => client.patch(`/api/jugadores/${id}`, data),
  delete: (id) => client.delete(`/api/jugadores/${id}`),
};

export const habilidadesApi = {
  getAll: () => client.get('/api/habilidades'),
  getById: (id) => client.get(`/api/habilidades/${id}`),
  getJugadores: (id) => client.get(`/api/habilidades/${id}/jugadores`),
  create: (data) => client.post('/api/habilidades', data),
  update: (id, data) => client.patch(`/api/habilidades/${id}`, data),
  delete: (id) => client.delete(`/api/habilidades/${id}`),
};

export const equiposDeportesApi = {
  getAll: () => client.get('/api/equipos-deportes'),
  getById: (id) => client.get(`/api/equipos-deportes/${id}`),
  create: (data) => client.post('/api/equipos-deportes', data),
  update: (id, data) => client.patch(`/api/equipos-deportes/${id}`, data),
  delete: (id) => client.delete(`/api/equipos-deportes/${id}`),
};

export const habilidadesJugadoresApi = {
  getAll: () => client.get('/api/habilidades-jugadores'),
  getById: (id) => client.get(`/api/habilidades-jugadores/${id}`),
  create: (data) => client.post('/api/habilidades-jugadores', data),
  update: (id, data) => client.patch(`/api/habilidades-jugadores/${id}`, data),
  delete: (id) => client.delete(`/api/habilidades-jugadores/${id}`),
};

export const contratosApi = {
  getAll: () => client.get('/api/contratos'),
  getById: (id) => client.get(`/api/contratos/${id}`),
  create: (data) => client.post('/api/contratos', data),
  update: (id, data) => client.patch(`/api/contratos/${id}`, data),
  finalizar: (id) => client.patch(`/api/contratos/${id}/finalizar`),
  delete: (id) => client.delete(`/api/contratos/${id}`),
};

export const torneosApi = {
  getAll: () => client.get('/api/torneos'),
  getById: (id) => client.get(`/api/torneos/${id}`),
  getFases: (id) => client.get(`/api/torneos/${id}/fases`),
  getInscripciones: (id) => client.get(`/api/torneos/${id}/inscripciones`),
  getEscenarios: (id) => client.get(`/api/torneos/${id}/escenarios`),
  create: (data) => client.post('/api/torneos', data),
  update: (id, data) => client.patch(`/api/torneos/${id}`, data),
  delete: (id) => client.delete(`/api/torneos/${id}`),
};

export const escenariosTorneosApi = {
  getAll: () => client.get('/api/escenarios-torneos'),
  getById: (id) => client.get(`/api/escenarios-torneos/${id}`),
  create: (data) => client.post('/api/escenarios-torneos', data),
  update: (id, data) => client.patch(`/api/escenarios-torneos/${id}`, data),
  delete: (id) => client.delete(`/api/escenarios-torneos/${id}`),
};

export const aficionadosApi = {
  getAll: () => client.get('/api/aficionados'),
  getMe: () => client.get('/api/aficionados/me'),
  getMyTeams: () => client.get('/api/aficionados/me/equipos'),
  followTeam: (equipoId) =>
    client.post('/api/aficionados/me/equipos', { equipoId }),
  unfollowTeam: (equipoId) =>
    client.delete(`/api/aficionados/me/equipos/${equipoId}`),
  getMetodosPago: (id) => client.get(`/api/aficionados/${id}/metodos-pago`),
};

export const inscripcionesApi = {
  getAll: () => client.get('/api/inscripciones'),
  getById: (id) => client.get(`/api/inscripciones/${id}`),
  create: (data) => client.post('/api/inscripciones', data),
  update: (id, data) => client.patch(`/api/inscripciones/${id}`, data),
  delete: (id) => client.delete(`/api/inscripciones/${id}`),
};

export const fasesApi = {
  getAll: () => client.get('/api/fases'),
  getById: (id) => client.get(`/api/fases/${id}`),
  getPartidos: (id) => client.get(`/api/fases/${id}/partidos`),
  getGrupos: (id) => client.get(`/api/fases/${id}/grupos`),
  getFinal: (id) => client.get(`/api/fases/${id}/final`),
  create: (data) => client.post('/api/fases', data),
  update: (id, data) => client.patch(`/api/fases/${id}`, data),
  delete: (id) => client.delete(`/api/fases/${id}`),
};

export const gruposApi = {
  getAll: () => client.get('/api/grupos'),
  getById: (id) => client.get(`/api/grupos/${id}`),
  getEquipos: (id) => client.get(`/api/grupos/${id}/equipos`),
  create: (data) => client.post('/api/grupos', data),
  update: (id, data) => client.patch(`/api/grupos/${id}`, data),
  delete: (id) => client.delete(`/api/grupos/${id}`),
};

export const finalesApi = {
  getAll: () => client.get('/api/finales'),
  getById: (id) => client.get(`/api/finales/${id}`),
  create: (data) => client.post('/api/finales', data),
  update: (id, data) => client.patch(`/api/finales/${id}`, data),
  delete: (id) => client.delete(`/api/finales/${id}`),
};

export const partidosApi = {
  getAll: () => client.get('/api/partidos'),
  getById: (id) => client.get(`/api/partidos/${id}`),
  getBoletos: (id) => client.get(`/api/partidos/${id}/boletos`),
  getApuestas: (id) => client.get(`/api/partidos/${id}/apuestas`),
  create: (data) => client.post('/api/partidos', data),
  update: (id, data) => client.patch(`/api/partidos/${id}`, data),
  delete: (id) => client.delete(`/api/partidos/${id}`),
};

export const apuestasApi = {
  getAvailableMatches: () => client.get('/api/apuestas/disponibles'),
  getAll: () => client.get('/api/apuestas'),
  getByAficionado: (id) => client.get(`/api/apuestas/aficionado/${id}`),
  create: (data) => client.post('/api/apuestas', data),
  update: (id, data) => client.patch(`/api/apuestas/${id}`, data),
  cancel: (id) => client.delete(`/api/apuestas/${id}`),
};

export const boletosApi = {
  getAvailableMatches: () => client.get('/api/boletos/partidos-disponibles'),
  getAvailableLocalities: (partidoId) =>
    client.get(`/api/boletos/partidos/${partidoId}/localidades-disponibles`),
  getMine: () => client.get('/api/boletos/mis-boletos'),
  purchase: (data) => client.post('/api/boletos/compras', data),
};

export const pelotasApi = {
  getAll: () => client.get('/pelotas'),
};

export const posicionesEspacialesApi = {
  getAll: () => client.get('/posiciones-espaciales'),
  update: (id, data) => client.patch(`/posiciones-espaciales/${id}`, data),
};

export const anotacionesApi = {
  getAll: () => client.get('/api/anotaciones'),
  getById: (id) => client.get(`/api/anotaciones/${id}`),
  create: (data) => client.post('/api/anotaciones', data),
  update: (id, data) => client.patch(`/api/anotaciones/${id}`, data),
  delete: (id) => client.delete(`/api/anotaciones/${id}`),
};

export const escenariosApi = {
  getAll: () => client.get('/api/escenarios'),
  getById: (id) => client.get(`/api/escenarios/${id}`),
  getTorneos: (id) => client.get(`/api/escenarios/${id}/torneos`),
};

export default client;

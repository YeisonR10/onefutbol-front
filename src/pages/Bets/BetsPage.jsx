import React, { useEffect, useMemo, useState } from 'react';
import { BadgeDollarSign, CalendarDays, Check, Clock3, Pencil, RefreshCw, Trophy, X } from 'lucide-react';
import { aficionadosApi, apuestasApi, equiposApi, partidosApi } from '../../api/client';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import { useNotifications } from '../../context/NotificationsContext';
import { useToast } from '../../components/common/Toast';
import './BetsPage.css';

const unwrapData = (response) => response?.data ?? response;

const getRecords = (response, collectionKeys = []) => {
  const data = unwrapData(response);
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.content)) return data.content;
  const collection = collectionKeys.find((key) => Array.isArray(data[key]));
  return collection ? data[collection] : [data];
};

const exactScorePattern = /^\s*\d{1,3}\s*-\s*\d{1,3}\s*$/;

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date)
    : 'Fecha no disponible';
};

const money = (value) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);

const getRoleNames = (role) => {
  if (Array.isArray(role)) {
    return role.map((item) => (typeof item === 'string' ? item : item?.name || '')).join(' ');
  }
  if (role && typeof role === 'object') return role.name || role.nombre || '';
  return String(role || '');
};

const initialForm = {
  monto: '1000',
  cuota: '',
  pronostico: '',
  metodoPagoAficionadoId: '',
};

export default function BetsPage() {
  const { user } = useAuth();
  const { notifications } = useNotifications();
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState('available');
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [availableMatches, setAvailableMatches] = useState([]);
  const [matches, setMatches] = useState([]);
  const [teams, setTeams] = useState([]);
  const [aficionadoId, setAficionadoId] = useState(null);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [myBets, setMyBets] = useState([]);
  const [profileError, setProfileError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [adminMatchId, setAdminMatchId] = useState('');
  const [adminBets, setAdminBets] = useState([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [editingBet, setEditingBet] = useState(null);
  const [form, setForm] = useState(initialForm);
  const [cancelBet, setCancelBet] = useState(null);

  const roleNames = getRoleNames(user?.role).toUpperCase();
  const canReviewMatchBets = /ADMIN|DEPORTIVO|GESTOR/.test(roleNames);
  const latestBetNotification = notifications.find(
    (notification) =>
      ['APUESTA_REGISTRADA', 'APUESTA_LIQUIDADA'].includes(notification.type) &&
      Number(notification.data?.apuesta?.aficionadoId) === Number(aficionadoId),
  );

  const teamsById = useMemo(() => new Map(teams.map((team) => [Number(team.id), team])), [teams]);
  const matchesById = useMemo(() => new Map(matches.map((match) => [Number(match.id), match])), [matches]);
  const selectedMatch =
    availableMatches.find((match) => Number(match.id) === Number(selectedMatchId))
    || matchesById.get(Number(selectedMatchId));

  const teamName = (id) => teamsById.get(Number(id))?.nombre || `Equipo #${id ?? '—'}`;
  const matchTitle = (match) =>
    `${teamName(match.equipoLocalId ?? match.equipoLocal?.id)} vs ${teamName(match.equipoVisitanteId ?? match.equipoVisitante?.id)}`;

  const refreshMyBets = async (id = aficionadoId) => {
    if (!id) return;
    const response = await apuestasApi.getByAficionado(id);
    setMyBets(getRecords(response, ['apuestas']));
  };

  useEffect(() => {
    let active = true;

    const loadPage = async () => {
      setLoading(true);
      setLoadError('');
      try {
        const [availableResponse, matchesResponse, teamsResponse, aficionadoResponse] = await Promise.all([
          apuestasApi.getAvailableMatches(),
          partidosApi.getAll(),
          equiposApi.getAll(),
          aficionadosApi.getMe(),
        ]);
        if (!active) return;

        const available = getRecords(availableResponse, ['partidos']);
        const allMatches = getRecords(matchesResponse, ['partidos']);
        const allTeams = getRecords(teamsResponse, ['equipos']);
        const aficionado = unwrapData(aficionadoResponse);
        setAvailableMatches(available);
        setMatches(allMatches);
        setTeams(allTeams);
        if (available.length) {
          setSelectedMatchId((current) => current || String(available[0].id));
        }
        if (allMatches.length) {
          setAdminMatchId((current) => current || String(allMatches[0].id));
        }

        const id = Number(aficionado?.id);
        if (!Number.isSafeInteger(id) || id <= 0) {
          setProfileError(
            'No se encontró un perfil de aficionado asociado al correo de esta sesión. Puedes consultar apuestas por partido si tienes permisos de administración.',
          );
          return;
        }

        setAficionadoId(id);
        setProfileError('');
        const [methodsResult, betsResult] = await Promise.allSettled([
          aficionadosApi.getMetodosPago(id),
          apuestasApi.getByAficionado(id),
        ]);
        if (!active) return;

        if (methodsResult.status === 'fulfilled') {
          const methods = getRecords(methodsResult.value, ['metodosPago', 'metodosPagoAficionado']);
          setPaymentMethods(
            methods.filter(
              (method) =>
                method.activo !== false &&
                method.metodoPago?.activo !== false &&
                Number(method.aficionadoId ?? method.aficionado?.id ?? id) === id,
            ),
          );
        } else {
          setProfileError(methodsResult.reason?.message || 'No se pudieron cargar tus métodos de pago.');
        }
        if (betsResult.status === 'fulfilled') {
          setMyBets(getRecords(betsResult.value, ['apuestas']));
        } else {
          showToast(betsResult.reason?.message || 'No se pudo cargar tu historial de apuestas.', 'error');
        }
      } catch (error) {
        if (!active) return;
        setLoadError(error.message || 'No se pudieron cargar los datos de apuestas.');
      } finally {
        if (active) setLoading(false);
      }
    };

    loadPage();
    return () => {
      active = false;
    };
  }, [refreshKey, showToast, user?.email]);

  useEffect(() => {
    if (!aficionadoId || !latestBetNotification) return;
    refreshMyBets().catch((error) => {
      showToast(error.message || 'No se pudo actualizar el historial tras la notificación de apuesta.', 'error');
    });
  }, [aficionadoId, latestBetNotification?.id, showToast]);

  useEffect(() => {
    if (activeTab !== 'admin' || !canReviewMatchBets || !adminMatchId) return undefined;
    let active = true;
    setAdminLoading(true);
    partidosApi
      .getApuestas(adminMatchId)
      .then((response) => {
        if (active) setAdminBets(getRecords(response, ['apuestas']));
      })
      .catch((error) => {
        if (active) {
          setAdminBets([]);
          showToast(error.message || 'No se pudieron consultar las apuestas del partido.', 'error');
        }
      })
      .finally(() => {
        if (active) setAdminLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, adminMatchId, canReviewMatchBets, showToast]);

  const beginEdit = (bet) => {
    setEditingBet(bet);
    setSelectedMatchId(String(bet.partidoId));
    setForm({
      monto: String(bet.monto),
      cuota: String(bet.cuota),
      pronostico: String(bet.pronostico || ''),
      metodoPagoAficionadoId: String(bet.metodoPagoAficionadoId || ''),
    });
    setActiveTab('available');
  };

  const clearForm = () => {
    setEditingBet(null);
    setForm(initialForm);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!aficionadoId) {
      showToast('No se encontró el perfil de aficionado para registrar la apuesta.', 'error');
      return;
    }

    const matchId = Number(editingBet?.partidoId ?? selectedMatchId);
    if (!Number.isSafeInteger(matchId) || matchId <= 0) {
      showToast('Selecciona un partido antes de registrar la apuesta.', 'error');
      return;
    }

    const amount = Number(form.monto);
    const odds = Number(form.cuota);
    if (!Number.isFinite(amount) || amount < 0.01 || amount > 99999999.99) {
      showToast('El valor apostado debe estar entre 0,01 y 99.999.999,99.', 'error');
      return;
    }
    if (!editingBet && (!Number.isFinite(odds) || odds < 1.01 || odds > 999.99)) {
      showToast('La cuota debe estar entre 1,01 y 999,99.', 'error');
      return;
    }
    if (!exactScorePattern.test(form.pronostico)) {
      showToast('Ingresa el marcador pronosticado en formato local-visitante, por ejemplo 2-1.', 'error');
      return;
    }
    if (!editingBet && !paymentMethods.some((method) => Number(method.id) === Number(form.metodoPagoAficionadoId))) {
      showToast('Selecciona uno de tus métodos de pago activos.', 'error');
      return;
    }

    setSaving(true);
    try {
      if (editingBet) {
        await apuestasApi.update(editingBet.id, {
          monto: amount,
          pronostico: form.pronostico.trim(),
        });
        showToast('La apuesta se actualizó correctamente.', 'success');
      } else {
        await apuestasApi.create({
          monto: amount,
          cuota: odds,
          pronostico: form.pronostico.trim(),
          aficionadoId,
          partidoId: matchId,
          metodoPagoAficionadoId: Number(form.metodoPagoAficionadoId),
        });
        showToast('La apuesta se registró correctamente.', 'success');
      }
      await refreshMyBets();
      clearForm();
    } catch (error) {
      showToast(error.message || 'No se pudo guardar la apuesta.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelBet = async () => {
    if (!cancelBet) return;
    setSaving(true);
    try {
      await apuestasApi.cancel(cancelBet.id);
      showToast('La apuesta fue cancelada y su valor quedó liquidado según las reglas.', 'success');
      await refreshMyBets();
    } catch (error) {
      showToast(error.message || 'No se pudo cancelar la apuesta.', 'error');
    } finally {
      setSaving(false);
      setCancelBet(null);
    }
  };

  const renderBetStatus = (status) => {
    const normalized = String(status || '').toUpperCase();
    const className =
      normalized === 'GANADA'
        ? 'bet-status-won'
        : normalized === 'PERDIDA'
          ? 'bet-status-lost'
          : normalized === 'ANULADA' || normalized === 'CANCELADA'
            ? 'bet-status-void'
            : 'bet-status-pending';
    return <span className={`bet-status ${className}`}>{status || 'Sin estado'}</span>;
  };

  if (loading) {
    return (
      <div className="bets-page-loading">
        <span className="spinner spinner-lg" /> Cargando apuestas...
      </div>
    );
  }

  return (
    <section className="bets-page">
      <header className="bets-page-heading">
        <div>
          <span className="eyebrow">
            <BadgeDollarSign size={16} /> Mercado de partidos
          </span>
          <h2>Pronostica y consulta tus apuestas</h2>
          <p>Registra un marcador exacto antes del inicio y sigue el estado de liquidación.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => setRefreshKey((value) => value + 1)}>
          <RefreshCw size={16} /> Actualizar
        </button>
      </header>

      {loadError && (
        <div className="bets-alert bets-alert-error" role="alert">
          {loadError}
        </div>
      )}
      {profileError && (
        <div className="bets-alert bets-alert-info" role="status">
          {profileError}
        </div>
      )}

      <nav className="bets-tabs" aria-label="Secciones de apuestas">
        <button
          type="button"
          className={activeTab === 'available' ? 'active' : ''}
          onClick={() => setActiveTab('available')}
        >
          Partidos disponibles
        </button>
        <button type="button" className={activeTab === 'mine' ? 'active' : ''} onClick={() => setActiveTab('mine')}>
          Mis apuestas <span>{myBets.length}</span>
        </button>
        {canReviewMatchBets && (
          <button type="button" className={activeTab === 'admin' ? 'active' : ''} onClick={() => setActiveTab('admin')}>
            Consulta por partido
          </button>
        )}
      </nav>

      {activeTab === 'available' && (
        <div className="bets-content-grid">
          <section className="bets-card">
            <div className="bets-section-title">
              <div>
                <CalendarDays size={18} />
                <h3>Partidos habilitados</h3>
              </div>
              <span>{availableMatches.length} disponibles</span>
            </div>
            {availableMatches.length === 0 ? (
              <p className="bets-empty">No hay partidos con apuestas abiertas en este momento.</p>
            ) : (
              <div className="available-match-list">
                {availableMatches.map((match) => (
                  <button
                    type="button"
                    className={`available-match${String(match.id) === String(selectedMatchId) ? ' selected' : ''}`}
                    key={match.id}
                    onClick={() => {
                      setSelectedMatchId(String(match.id));
                      if (!editingBet) setForm(initialForm);
                    }}
                  >
                    <strong>{matchTitle(match)}</strong>
                    <span>{formatDate(match.fechaHora)}</span>
                    <small>Estado: {match.estado}</small>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="bets-card bet-form-card">
            <div className="bets-section-title">
              <div>
                <Trophy size={18} />
                <h3>{editingBet ? `Editar apuesta #${editingBet.id}` : 'Registrar pronóstico'}</h3>
              </div>
            </div>
            {!aficionadoId ? (
              <p className="bets-empty">Necesitas un perfil de aficionado asociado a tu cuenta para apostar.</p>
            ) : !paymentMethods.length && !editingBet ? (
              <p className="bets-empty">
                No tienes métodos de pago activos registrados. Agrega uno para poder apostar.
              </p>
            ) : !selectedMatch ? (
              <p className="bets-empty">Selecciona un partido disponible para continuar.</p>
            ) : (
              <>
                <div className="bet-selected-match">
                  <strong>{matchTitle(selectedMatch)}</strong>
                  <span>{formatDate(selectedMatch.fechaHora)}</span>
                </div>
                <form className="bet-form" onSubmit={handleSubmit}>
                  <label>
                    Marcador exacto (local - visitante)
                    <input
                      required
                      maxLength={15}
                      pattern={exactScorePattern.source}
                      placeholder="Ej. 2-1"
                      value={form.pronostico}
                      onChange={(event) => setForm({ ...form, pronostico: event.target.value })}
                    />
                  </label>
                  <div className="bet-form-row">
                    <label>
                      Valor apostado (COP)
                      <input
                        type="number"
                        required
                        min="0.01"
                        max="99999999.99"
                        step="0.01"
                        value={form.monto}
                        onChange={(event) => setForm({ ...form, monto: event.target.value })}
                      />
                    </label>
                    <label>
                      Cuota
                      <input
                        type="number"
                        required
                        min="1.01"
                        max="999.99"
                        step="0.01"
                        disabled={Boolean(editingBet)}
                        value={form.cuota}
                        onChange={(event) => setForm({ ...form, cuota: event.target.value })}
                        placeholder="Ej. 2.50"
                      />
                    </label>
                  </div>
                  {!editingBet && (
                    <label>
                      Método de pago
                      <select
                        required
                        value={form.metodoPagoAficionadoId}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            metodoPagoAficionadoId: event.target.value,
                          })
                        }
                      >
                        <option value="">Selecciona un método</option>
                        {paymentMethods.map((method) => (
                          <option key={method.id} value={method.id}>
                            {method.alias}
                            {method.metodoPago?.nombre ? ` · ${method.metodoPago.nombre}` : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {Number(form.monto) > 0 && Number(form.cuota) >= 1.01 && (
                    <p className="potential-payout">
                      Ganancia potencial: <strong>{money(Number(form.monto) * Number(form.cuota))}</strong>
                    </p>
                  )}
                  <div className="bet-form-actions">
                    <button
                      className="btn btn-primary"
                      type="submit"
                      disabled={saving}
                    >
                      {saving ? 'Guardando...' : editingBet ? 'Guardar cambios' : 'Realizar apuesta'}
                    </button>
                    {editingBet && (
                      <button className="btn btn-secondary" type="button" onClick={clearForm} disabled={saving}>
                        Cancelar edición
                      </button>
                    )}
                  </div>
                </form>
                {editingBet && (
                  <p className="bet-edit-note">La cuota y el método de pago se mantienen como fueron registrados.</p>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {activeTab === 'mine' && (
        <section className="bets-card">
          <div className="bets-section-title">
            <div>
              <Clock3 size={18} />
              <h3>Historial de mis apuestas</h3>
            </div>
            <span>{myBets.length} registros</span>
          </div>
          {!aficionadoId ? (
            <p className="bets-empty">No hay un perfil de aficionado asociado a esta sesión.</p>
          ) : myBets.length === 0 ? (
            <p className="bets-empty">Aún no has realizado apuestas.</p>
          ) : (
            <div className="bet-history-list">
              {myBets.map((bet) => {
                const match = matchesById.get(Number(bet.partidoId));
                const editable = bet.estado === 'PENDIENTE';
                return (
                  <article className="bet-history-item" key={bet.id}>
                    <div className="bet-history-main">
                      <div className="bet-history-heading">
                        <strong>{match ? matchTitle(match) : `Partido #${bet.partidoId}`}</strong>
                        {renderBetStatus(bet.estado)}
                      </div>
                      <span className="bet-pronostico">
                        Pronóstico: <b>{bet.pronostico}</b>
                      </span>
                      <span>
                        {formatDate(bet.fechaHora)} · Cuota {Number(bet.cuota).toFixed(2)}
                      </span>
                    </div>
                    <div className="bet-history-values">
                      <span>
                        Apostado <strong>{money(bet.monto)}</strong>
                      </span>
                      <span>
                        Ganancia potencial <strong>{money(bet.gananciaPotencial)}</strong>
                      </span>
                      {bet.valorLiquidado != null && (
                        <span>
                          Liquidado <strong>{money(bet.valorLiquidado)}</strong>
                        </span>
                      )}
                    </div>
                    {editable && (
                      <div className="bet-history-actions">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => beginEdit(bet)}>
                          <Pencil size={14} /> Editar
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => setCancelBet(bet)}>
                          <X size={14} /> Cancelar apuesta
                        </button>
                      </div>
                    )}
                    {bet.fechaLiquidacion && (
                      <small className="bet-settled-date">Liquidada: {formatDate(bet.fechaLiquidacion)}</small>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeTab === 'admin' && canReviewMatchBets && (
        <section className="bets-card">
          <div className="bets-section-title">
            <div>
              <Check size={18} />
              <h3>Apuestas registradas por partido</h3>
            </div>
            <label className="admin-match-select">
              <span>Partido</span>
              <select value={adminMatchId} onChange={(event) => setAdminMatchId(event.target.value)}>
                <option value="">Selecciona un partido</option>
                {matches.map((match) => (
                  <option key={match.id} value={match.id}>
                    {matchTitle(match)} · #{match.id}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {adminLoading ? (
            <p className="bets-empty">Cargando apuestas del partido...</p>
          ) : adminBets.length === 0 ? (
            <p className="bets-empty">No hay apuestas registradas para este partido.</p>
          ) : (
            <div className="admin-bets-table-wrap">
              <table className="admin-bets-table">
                <thead>
                  <tr>
                    <th>Aficionado</th>
                    <th>Pronóstico</th>
                    <th>Monto</th>
                    <th>Cuota</th>
                    <th>Estado</th>
                    <th>Liquidación</th>
                  </tr>
                </thead>
                <tbody>
                  {adminBets.map((bet) => (
                    <tr key={bet.id}>
                      <td>
                        {[bet.aficionado?.nombres, bet.aficionado?.apellidos].filter(Boolean).join(' ') ||
                          `Aficionado #${bet.aficionadoId ?? bet.aficionado?.id ?? '—'}`}
                      </td>
                      <td>{bet.pronostico}</td>
                      <td>{money(bet.monto)}</td>
                      <td>{Number(bet.cuota).toFixed(2)}</td>
                      <td>{renderBetStatus(bet.estado)}</td>
                      <td>{bet.valorLiquidado == null ? 'Pendiente' : money(bet.valorLiquidado)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        isOpen={Boolean(cancelBet)}
        onClose={() => setCancelBet(null)}
        onConfirm={handleCancelBet}
        title="Cancelar apuesta"
        message={`¿Deseas cancelar la apuesta #${cancelBet?.id}? Solo se permite mientras las apuestas del partido sigan abiertas.`}
        confirmText="Cancelar apuesta"
        cancelText="Conservar apuesta"
        loading={saving}
        variant="danger"
      />
    </section>
  );
}

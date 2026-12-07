import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  Circle,
  Clock3,
  Radio,
  Save,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  anotacionesApi,
  equiposApi,
  jugadoresApi,
  partidosApi,
  posicionesEspacialesApi,
} from '../../api/client';
import { useToast } from '../../components/common/Toast';
import './MatchTrackingPage.css';

const FIELD_LENGTH = 105;
const FIELD_WIDTH = 68;
const FIELD_INSET_PERCENT = 3;
const FIELD_PLAYABLE_PERCENT = 94;

const unwrapData = (response) => response?.data ?? response;

const getRecords = (response, collectionKeys = []) => {
  const data = unwrapData(response);
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.content)) return data.content;
  const collection = collectionKeys.find((key) => Array.isArray(data[key]));
  return collection ? data[collection] : [];
};

const isMatchInProgress = (status) => String(status || '').trim().toUpperCase() === 'EN PROCESO';

const isActiveContract = (contract) =>
  contract.activo === true || contract.activo === 1 || contract.activo === 'true';

const sortPositions = (positions) => [...positions].sort((left, right) => {
  const leftTime = new Date(left.momento || 0).getTime();
  const rightTime = new Date(right.momento || 0).getTime();
  return rightTime - leftTime || Number(right.id) - Number(left.id);
});

const coordinateToFieldPercent = (value, max) =>
  FIELD_INSET_PERCENT
  + Math.min(1, Math.max(0, Number(value) / max)) * FIELD_PLAYABLE_PERCENT;

const getPlayerName = (player, fallbackId) =>
  [player?.nombres ?? player?.nombre, player?.apellidos].filter(Boolean).join(' ')
  || `Jugador #${fallbackId}`;

const getAnnotationPlayerName = (annotation) =>
  annotation?.jugadorNombre
  || annotation?.jugador?.nombre
  || [annotation?.jugador?.nombres, annotation?.jugador?.apellidos].filter(Boolean).join(' ')
  || 'Jugador no identificado';

export default function MatchTrackingPage() {
  const { matchId } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const parsedMatchId = Number(matchId);
  const [match, setMatch] = useState(null);
  const [teams, setTeams] = useState([]);
  const [players, setPlayers] = useState([]);
  const [ball, setBall] = useState(null);
  const [positions, setPositions] = useState([]);
  const [annotations, setAnnotations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [socketStatus, setSocketStatus] = useState('conectando');
  const [subscribed, setSubscribed] = useState(false);
  const [selectedPositionId, setSelectedPositionId] = useState('');
  const [positionMode, setPositionMode] = useState('update');
  const [positionTargetType, setPositionTargetType] = useState('jugador');
  const [newPositionPlayerId, setNewPositionPlayerId] = useState('');
  const [coordinates, setCoordinates] = useState({ x: '', y: '' });
  const [saving, setSaving] = useState(false);
  const livePositionEvents = useRef(new Map());
  const socketRef = useRef(null);
  const returnToMatches = () =>
    navigate('/tournaments', { state: { tournamentsTab: 'partidos' } });

  const participantIds = useMemo(
    () => new Set(players.map((player) => Number(player.id))),
    [players],
  );
  const homeTeam = teams.find((team) => String(team.id) === String(match?.equipoLocalId));
  const awayTeam = teams.find((team) => String(team.id) === String(match?.equipoVisitanteId));
  const canEdit = isMatchInProgress(match?.estado);

  const latestPlayerPositions = useMemo(() => {
    const latest = new Map();
    positions.forEach((position) => {
      const playerId = Number(position.jugadorId);
      if (!participantIds.has(playerId)) return;
      const previous = latest.get(playerId);
      if (!previous || new Date(position.momento || 0) >= new Date(previous.momento || 0)) {
        latest.set(playerId, position);
      }
    });
    return Array.from(latest.values());
  }, [participantIds, positions]);

  const selectedPosition = positions.find(
    (position) => String(position.id) === selectedPositionId,
  );

  const latestBallPosition = useMemo(() => {
    if (!ball) return null;
    return positions.find((position) => Number(position.pelotaId) === Number(ball.id)) || null;
  }, [ball, positions]);

  const editablePositions = useMemo(() => {
    const available = new Map(
      latestPlayerPositions.map((position) => [String(position.id), position]),
    );
    if (latestBallPosition) available.set(String(latestBallPosition.id), latestBallPosition);
    return Array.from(available.values());
  }, [latestBallPosition, latestPlayerPositions]);

  const hasCreateTarget = positionTargetType === 'pelota'
    ? Boolean(ball)
    : players.some((player) => String(player.id) === String(newPositionPlayerId));

  const unpositionedPlayers = useMemo(() => {
    const positionedIds = new Set(latestPlayerPositions.map((position) => Number(position.jugadorId)));
    return players.filter((player) => !positionedIds.has(Number(player.id)));
  }, [latestPlayerPositions, players]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setHistoryError('');
    setSocketStatus('conectando');
    setSubscribed(false);
    setMatch(null);
    setTeams([]);
    setPlayers([]);
    setBall(null);
    setPositions([]);
    setAnnotations([]);
    setSelectedPositionId('');
    setPositionMode('update');
    setPositionTargetType('jugador');
    setNewPositionPlayerId('');
    livePositionEvents.current.clear();

    if (!Number.isSafeInteger(parsedMatchId) || parsedMatchId <= 0) {
      setError('El identificador del partido no es válido.');
      setLoading(false);
      return () => { cancelled = true; };
    }

    const load = async () => {
      try {
        const [matchResponse, teamsResponse, playersResponse, positionsResponse, annotationsResponse] =
          await Promise.all([
            partidosApi.getById(parsedMatchId),
            equiposApi.getAll(),
            jugadoresApi.getAll(),
            posicionesEspacialesApi.getAll(),
            anotacionesApi.getAll(),
          ]);
        if (cancelled) return;

        const loadedMatch = unwrapData(matchResponse);
        if (!loadedMatch?.id) throw new Error('No se encontró el partido seleccionado.');

        const loadedTeams = getRecords(teamsResponse, ['equipos']);
        const allPlayers = getRecords(playersResponse, ['jugadores']);
        const teamIds = [
          loadedMatch.equipoLocalId ?? loadedMatch.equipoLocal?.id,
          loadedMatch.equipoVisitanteId ?? loadedMatch.equipoVisitante?.id,
        ].filter((id) => id != null).map(Number);
        const rosters = await Promise.all(teamIds.map((teamId) => equiposApi.getJugadores(teamId)));
        if (cancelled) return;

        const playerLookup = new Map(allPlayers.map((player) => [Number(player.id), player]));
        const teamLookup = new Map(loadedTeams.map((team) => [Number(team.id), team]));
        const eligiblePlayers = new Map();
        rosters.forEach((response, rosterIndex) => {
          const fallbackTeamId = teamIds[rosterIndex];
          getRecords(response, ['jugadores', 'contratos']).forEach((contract) => {
            if (!isActiveContract(contract)) return;
            const playerId = Number(contract.jugadorId ?? contract.jugador?.id);
            if (!Number.isSafeInteger(playerId) || playerId <= 0) return;
            const teamId = Number(contract.equipoId ?? fallbackTeamId);
            const player = playerLookup.get(playerId) || contract.jugador;
            eligiblePlayers.set(playerId, {
              id: playerId,
              name: contract.jugadorNombre || getPlayerName(player, playerId),
              teamId,
              teamName: teamLookup.get(teamId)?.nombre || `Equipo #${teamId}`,
            });
          });
        });

        const matchBallId = loadedMatch.pelotaId ?? loadedMatch.pelota?.id;
        const matchBall = matchBallId != null
          ? { id: Number(matchBallId), tipo: null, partidoId: parsedMatchId }
          : null;
        const participantPlayerIds = new Set(eligiblePlayers.keys());
        const historicalPositions = getRecords(positionsResponse, ['posiciones', 'items'])
          .filter((position) =>
            participantPlayerIds.has(Number(position.jugadorId))
            || (matchBall && Number(position.pelotaId) === Number(matchBall.id)))
          .map((position) => ({ ...position, partidoId: parsedMatchId }));
        const matchAnnotations = getRecords(annotationsResponse, ['anotaciones'])
          .filter((annotation) =>
            String(annotation.partidoId ?? annotation.partido?.id) === String(parsedMatchId));

        setMatch(loadedMatch);
        setTeams(loadedTeams);
        setPlayers(Array.from(eligiblePlayers.values()));
        setBall(matchBall);
        setPositions(sortPositions(historicalPositions));
        setAnnotations(matchAnnotations);

        const sortedPositions = sortPositions(historicalPositions);
        const firstPosition = sortedPositions.find((position) =>
          participantPlayerIds.has(Number(position.jugadorId)))
          || sortedPositions.find((position) =>
            matchBall && Number(position.pelotaId) === Number(matchBall.id));
        if (firstPosition) {
          setSelectedPositionId(String(firstPosition.id));
          setCoordinates({
            x: String(Number(firstPosition.x)),
            y: String(Number(firstPosition.y)),
          });
        }
      } catch (loadError) {
        if (!cancelled) setError(loadError.message || 'No se pudo cargar el seguimiento del partido.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => { cancelled = true; };
  }, [parsedMatchId]);

  useEffect(() => {
    if (!match?.id) return undefined;
    const currentMatchId = Number(match.id);
    const socketUrl = import.meta.env.VITE_API_URL || window.location.origin;
    const socket = io(socketUrl, { transports: ['websocket'] });
    socketRef.current = socket;
    const refreshHistory = async () => {
      try {
        const response = await posicionesEspacialesApi.getAll();
        const records = getRecords(response, ['posiciones', 'items'])
          .filter((position) =>
            participantIds.has(Number(position.jugadorId))
            || (ball && Number(position.pelotaId) === Number(ball.id)))
          .map((position) => ({ ...position, partidoId: currentMatchId }));
        setPositions((current) => {
          const merged = new Map(records.map((position) => [String(position.id), position]));
          livePositionEvents.current.forEach((position, id) => {
            if (position === null) merged.delete(id);
            else merged.set(id, position);
          });
          return sortPositions(Array.from(merged.values()));
        });
        setHistoryError('');
      } catch (historyLoadError) {
        setHistoryError(historyLoadError.message || 'No se pudo actualizar el historial de posiciones.');
      }
    };

    const isCurrentMatchEvent = (payload) =>
      Number(payload?.partidoId ?? payload?.anotacion?.partidoId) === currentMatchId;

    const updatePosition = (payload) => {
      if (!isCurrentMatchEvent(payload) || payload?.id == null) return;
      const position = { ...payload, partidoId: currentMatchId };
      const playerId = Number(position.jugadorId);
      if (
        position.jugadorId != null
        && !participantIds.has(playerId)
        && (!ball || Number(position.pelotaId) !== Number(ball.id))
      ) return;
      const id = String(position.id);
      livePositionEvents.current.set(id, position);
      setPositions((current) =>
        sortPositions([...current.filter((item) => String(item.id) !== id), position]));
    };

    const deletePosition = (payload) => {
      if (!isCurrentMatchEvent(payload) || payload?.id == null) return;
      const id = String(payload.id);
      livePositionEvents.current.set(id, null);
      setPositions((current) => current.filter((item) => String(item.id) !== id));
    };

    socket.on('connect', () => {
      setSocketStatus('conectado');
      setSubscribed(false);
      socket.emit('subscribe_partido', { partidoId: currentMatchId });
    });
    socket.on('disconnect', () => {
      setSocketStatus('desconectado');
      setSubscribed(false);
    });
    socket.on('connect_error', () => {
      setSocketStatus('error');
    });
    socket.on('partido_subscribed', (payload) => {
      if (Number(payload?.partidoId) !== currentMatchId) return;
      setSubscribed(true);
      refreshHistory();
    });
    socket.on('posicion_espacial_creada', updatePosition);
    socket.on('posicion_espacial_actualizada', updatePosition);
    socket.on('posicion_espacial_eliminada', deletePosition);
    socket.on('anotacion_creada', (payload) => {
      if (!isCurrentMatchEvent(payload) || !payload?.anotacion) return;
      setAnnotations((current) => [
        payload.anotacion,
        ...current.filter((item) => String(item.id) !== String(payload.anotacion.id)),
      ]);
    });
    socket.on('marcador_actualizado', (payload) => {
      if (!isCurrentMatchEvent(payload)) return;
      setMatch((current) => current ? {
        ...current,
        golesLocal: payload.golesLocal ?? current.golesLocal,
        golesVisitante: payload.golesVisitante ?? current.golesVisitante,
      } : current);
    });

    return () => {
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [ball, match?.id, participantIds]);

  const startCreatePosition = (targetType, playerId = players[0]?.id) => {
    const selectedTargetType = targetType || (players.length ? 'jugador' : 'pelota');
    setPositionMode('create');
    setSelectedPositionId('');
    setPositionTargetType(selectedTargetType);
    setNewPositionPlayerId(playerId == null ? '' : String(playerId));
    setCoordinates({ x: String(FIELD_LENGTH / 2), y: String(FIELD_WIDTH / 2) });
  };

  const selectPosition = (position) => {
    setSelectedPositionId(position ? String(position.id) : '');
    setPositionMode('update');
    setCoordinates(position
      ? { x: String(Number(position.x)), y: String(Number(position.y)) }
      : { x: '', y: '' });
  };

  const setCoordinatesFromField = (event) => {
    const canSetPosition = positionMode === 'create' ? hasCreateTarget : Boolean(selectedPosition);
    if (!canSetPosition || !canEdit) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const xPercent = (event.clientX - bounds.left) / bounds.width;
    const yPercent = (event.clientY - bounds.top) / bounds.height;
    const x = ((xPercent - FIELD_INSET_PERCENT / 100) / (FIELD_PLAYABLE_PERCENT / 100)) * FIELD_LENGTH;
    const y = ((yPercent - FIELD_INSET_PERCENT / 100) / (FIELD_PLAYABLE_PERCENT / 100)) * FIELD_WIDTH;
    setCoordinates({
      x: String(Math.round(Math.min(FIELD_LENGTH, Math.max(0, x)) * 100) / 100),
      y: String(Math.round(Math.min(FIELD_WIDTH, Math.max(0, y)) * 100) / 100),
    });
  };

  const savePosition = async (event) => {
    event.preventDefault();
    const x = Number(coordinates.x);
    const y = Number(coordinates.y);
    if (
      !selectedPosition
      || !Number.isFinite(x)
      || !Number.isFinite(y)
      || x < 0
      || x > FIELD_LENGTH
      || y < 0
      || y > FIELD_WIDTH
    ) return;

    setSaving(true);
    try {
      const updated = await posicionesEspacialesApi.update(selectedPosition.id, {
        x,
        y,
        partidoId: Number(match.id),
      });
      const position = { ...updated, partidoId: Number(match.id) };
      livePositionEvents.current.set(String(position.id), position);
      setPositions((current) =>
        sortPositions([...current.filter((item) => String(item.id) !== String(position.id)), position]));
      selectPosition(position);
      showToast('Posición actualizada correctamente.', 'success');
    } catch (saveError) {
      showToast(saveError.message || 'No se pudo actualizar la posición.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const createPosition = async (event) => {
    event.preventDefault();
    const x = Number(coordinates.x);
    const y = Number(coordinates.y);
    const socket = socketRef.current;
    if (
      !canEdit
      || !subscribed
      || !socket?.connected
      || !hasCreateTarget
      || !Number.isFinite(x)
      || !Number.isFinite(y)
      || x < 0
      || x > FIELD_LENGTH
      || y < 0
      || y > FIELD_WIDTH
    ) return;

    const payload = {
      x,
      y,
      partidoId: Number(match.id),
      ...(positionTargetType === 'pelota'
        ? { pelotaId: Number(ball.id) }
        : { jugadorId: Number(newPositionPlayerId) }),
    };

    setSaving(true);
    try {
      const result = await new Promise((resolve, reject) => {
        const timeout = window.setTimeout(
          () => reject(new Error('El backend no confirmó la creación de la posición.')),
          10000,
        );
        socket.emit('crear_posicion_espacial', payload, (response) => {
          window.clearTimeout(timeout);
          resolve(response);
        });
      });
      if (!result?.ok || !result.posicion?.id) {
        throw new Error(result?.error || 'No se pudo crear la posición espacial.');
      }

      const position = { ...result.posicion, partidoId: Number(match.id) };
      livePositionEvents.current.set(String(position.id), position);
      setPositions((current) =>
        sortPositions([...current.filter((item) => String(item.id) !== String(position.id)), position]));
      selectPosition(position);
      showToast('Posición registrada correctamente.', 'success');
    } catch (createError) {
      showToast(createError.message || 'No se pudo registrar la posición.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const playerById = useMemo(
    () => new Map(players.map((player) => [Number(player.id), player])),
    [players],
  );
  const matchStatusLabel = socketStatus === 'conectado' && subscribed
    ? 'En vivo'
    : socketStatus === 'conectando'
      ? 'Conectando'
      : socketStatus === 'error'
        ? 'Sin conexión'
        : 'Reconectando';
  const canSetFieldPosition = canEdit && (
    positionMode === 'create' ? hasCreateTarget : Boolean(selectedPosition)
  );

  if (loading) {
    return <div className="match-tracking-state"><span className="spinner spinner-lg" /> Cargando seguimiento...</div>;
  }

  if (error || !match) {
    return (
      <section className="match-tracking-page">
        <button className="btn btn-secondary" onClick={returnToMatches}><ArrowLeft size={16} /> Volver a partidos</button>
        <div className="match-tracking-error">{error || 'No se encontró el partido.'}</div>
      </section>
    );
  }

  return (
    <section className="match-tracking-page">
      <header className="tracking-header">
        <div>
          <button className="btn btn-secondary btn-sm" onClick={returnToMatches}>
            <ArrowLeft size={15} /> Volver a partidos
          </button>
          <h1>Seguimiento deportivo · Partido #{match.id}</h1>
          <p>
            {homeTeam?.nombre || `Equipo #${match.equipoLocalId}`}
            <strong>{match.golesLocal ?? 0} - {match.golesVisitante ?? 0}</strong>
            {awayTeam?.nombre || `Equipo #${match.equipoVisitanteId}`}
          </p>
        </div>
        <div className={`tracking-connection ${socketStatus === 'conectado' && subscribed ? 'is-live' : ''}`}>
          {socketStatus === 'conectado' && subscribed
            ? <Wifi size={16} />
            : socketStatus === 'error' || socketStatus === 'desconectado'
              ? <WifiOff size={16} />
              : <Radio size={16} />}
          <span>{matchStatusLabel}</span>
          <span className="badge badge-neutral">{match.estado || 'Sin estado'}</span>
        </div>
      </header>

      <div className="tracking-summary">
        <span><Activity size={16} /> {players.length} jugadores con contrato activo</span>
        <span><Circle size={15} /> {ball ? `Pelota #${ball.id}${ball.tipo ? ` · ${ball.tipo}` : ''}` : 'Sin pelota asociada'}</span>
        {match.fechaHora && <span><Clock3 size={15} /> {new Date(match.fechaHora).toLocaleString()}</span>}
      </div>

      {historyError && <p className="tracking-inline-error">{historyError}</p>}

      <div className="tracking-layout">
        <section className="tracking-board card">
          <div className="tracking-section-heading">
            <div>
              <h2>Pizarra del partido</h2>
              <p>Coordenadas del campo: 105 × 68. Selecciona un registro o crea uno nuevo y pulsa el campo para ubicarlo.</p>
            </div>
            <span className={`tracking-subscription ${subscribed ? 'is-live' : ''}`}>
              <span /> {subscribed ? 'Sala conectada' : 'Esperando sala'}
            </span>
          </div>

          <div className="tracking-field-wrap">
            <div
              className={`tracking-field ${canSetFieldPosition ? 'can-set-position' : ''}`}
              onClick={setCoordinatesFromField}
              aria-label="Campo de juego; selecciona una ubicación para asignar coordenadas"
            >
              <div className="tracking-field-lines">
                <span className="tracking-penalty-area is-left" />
                <span className="tracking-penalty-area is-right" />
              </div>
              {latestPlayerPositions.map((position) => {
                const player = playerById.get(Number(position.jugadorId));
                if (!player) return null;
                const isHome = Number(player.teamId) === Number(match.equipoLocalId);
                return (
                  <button
                    key={position.id}
                    type="button"
                    className={`tracking-player-marker ${isHome ? 'is-home' : 'is-away'} ${String(position.id) === selectedPositionId ? 'is-selected' : ''}`}
                    style={{
                      left: `${coordinateToFieldPercent(position.x, FIELD_LENGTH)}%`,
                      top: `${coordinateToFieldPercent(position.y, FIELD_WIDTH)}%`,
                    }}
                    title={`${player.name} · ${Number(position.x)}, ${Number(position.y)}`}
                    aria-label={`${player.name}, posición ${Number(position.x)}, ${Number(position.y)}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      selectPosition(position);
                    }}
                  >
                    {player.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}
                  </button>
                );
              })}
              {ball && (
                <button
                  type="button"
                  className={`tracking-ball-marker ${latestBallPosition ? '' : 'is-untracked'}`}
                  style={{
                    left: `${coordinateToFieldPercent(latestBallPosition?.x ?? FIELD_LENGTH / 2, FIELD_LENGTH)}%`,
                    top: `${coordinateToFieldPercent(latestBallPosition?.y ?? FIELD_WIDTH / 2, FIELD_WIDTH)}%`,
                  }}
                  title={latestBallPosition
                    ? `Pelota #${ball.id} · ${Number(latestBallPosition.x)}, ${Number(latestBallPosition.y)}`
                    : `Pelota #${ball.id} · sin posición registrada`}
                  aria-label={latestBallPosition ? `Pelota #${ball.id}` : `Pelota #${ball.id}, sin posición registrada`}
                  disabled={!latestBallPosition && !canEdit}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (latestBallPosition) selectPosition(latestBallPosition);
                    else if (canEdit) startCreatePosition('pelota');
                  }}
                >
                  <Circle size={19} fill="white" />
                </button>
              )}
              {canSetFieldPosition && coordinates.x !== '' && coordinates.y !== '' && (
                <span
                  className="tracking-preview-marker"
                  style={{
                    left: `${coordinateToFieldPercent(coordinates.x, FIELD_LENGTH)}%`,
                    top: `${coordinateToFieldPercent(coordinates.y, FIELD_WIDTH)}%`,
                  }}
                  aria-hidden="true"
                />
              )}
            </div>
          </div>

          <div className="tracking-legend">
            <span><i className="tracking-legend-dot is-home" /> {homeTeam?.nombre || 'Equipo local'}</span>
            <span><i className="tracking-legend-dot is-away" /> {awayTeam?.nombre || 'Equipo visitante'}</span>
            <span><Circle size={14} fill="white" /> Pelota</span>
          </div>
          {!latestPlayerPositions.length && (
            <p className="tracking-empty">No hay posiciones registradas para los jugadores participantes.</p>
          )}
          {unpositionedPlayers.length > 0 && (
            <div className="tracking-unpositioned">
              <strong>Sin posición registrada</strong>
              <div>
                {unpositionedPlayers.map((player) => (
                  <span key={player.id}>
                    <i className={`tracking-legend-dot ${Number(player.teamId) === Number(match.equipoLocalId) ? 'is-home' : 'is-away'}`} />
                    {player.name}
                  </span>
                ))}
              </div>
            </div>
          )}
          {ball && !latestBallPosition && (
            <p className="tracking-empty">
              La pelota está identificada y se muestra como marcador de referencia; el historial aún no contiene coordenadas para ella.
            </p>
          )}
        </section>

        <aside className="tracking-sidebar">
          <section className="card tracking-editor">
            <h2>{positionMode === 'create' ? 'Registrar posición' : 'Actualizar posición'}</h2>
            {!canEdit && <p className="tracking-readonly">Solo se pueden registrar o modificar posiciones cuando el partido está EN PROCESO.</p>}
            <div className="tracking-mode-toggle">
              <button
                type="button"
                className={`btn btn-sm ${positionMode === 'update' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setPositionMode('update')}
              >
                Actualizar existente
              </button>
              <button
                type="button"
                className={`btn btn-sm ${positionMode === 'create' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => startCreatePosition()}
                disabled={!players.length && !ball}
              >
                Nueva posición
              </button>
            </div>
            <form onSubmit={positionMode === 'create' ? createPosition : savePosition}>
              {positionMode === 'update' ? (
                <label>
                  Jugador o pelota y registro
                  <select
                    value={selectedPositionId}
                    onChange={(event) => {
                      const position = positions.find((item) => String(item.id) === event.target.value);
                      selectPosition(position);
                    }}
                    disabled={!editablePositions.length}
                  >
                    <option value="">Selecciona un jugador o pelota con posición</option>
                    {editablePositions.map((position) => {
                      const player = playerById.get(Number(position.jugadorId));
                      const isBallPosition = ball
                        && Number(position.pelotaId) === Number(ball.id);
                      const entityLabel = isBallPosition
                        ? `Pelota #${ball.id}${player ? ` · ${player.name}` : ''}`
                        : player?.name || `Jugador #${position.jugadorId}`;
                      return <option key={position.id} value={position.id}>{entityLabel} · #{position.id}</option>;
                    })}
                  </select>
                </label>
              ) : (
                <>
                  <label>
                    Tipo de posición
                    <select
                      value={positionTargetType}
                      onChange={(event) => setPositionTargetType(event.target.value)}
                    >
                      {players.length > 0 && <option value="jugador">Jugador</option>}
                      {ball && <option value="pelota">Pelota #{ball.id}</option>}
                    </select>
                  </label>
                  {positionTargetType === 'jugador' && (
                    <label>
                      Jugador
                      <select
                        required
                        value={newPositionPlayerId}
                        onChange={(event) => setNewPositionPlayerId(event.target.value)}
                        disabled={!players.length}
                      >
                        <option value="">Selecciona un jugador</option>
                        {players.map((player) => (
                          <option key={player.id} value={player.id}>{player.name} · {player.teamName}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {!subscribed && (
                    <p className="tracking-readonly">Conectando a la sala del partido para registrar la posición…</p>
                  )}
                </>
              )}
              <div className="tracking-coordinate-fields">
                <label>
                  X (0–105)
                  <input
                    type="number"
                    min="0"
                    max={FIELD_LENGTH}
                    step="0.01"
                    value={coordinates.x}
                    onChange={(event) => setCoordinates((current) => ({ ...current, x: event.target.value }))}
                    disabled={!canEdit || !selectedPosition}
                    required
                  />
                </label>
                <label>
                  Y (0–68)
                  <input
                    type="number"
                    min="0"
                    max={FIELD_WIDTH}
                    step="0.01"
                    value={coordinates.y}
                    onChange={(event) => setCoordinates((current) => ({ ...current, y: event.target.value }))}
                    disabled={!canEdit || !selectedPosition}
                    required
                  />
                </label>
              </div>
              <button
                className="btn btn-primary"
                type="submit"
                disabled={
                  !canEdit
                  || saving
                  || (positionMode === 'update' && !selectedPosition)
                  || (positionMode === 'create' && (!hasCreateTarget || !subscribed))
                }
              >
                <Save size={16} />
                {saving
                  ? 'Guardando...'
                  : positionMode === 'create'
                    ? 'Registrar posición'
                    : 'Guardar posición'}
              </button>
            </form>
            <p className="tracking-editor-hint">
              {positionMode === 'create'
                ? 'La posición se registra en tiempo real mediante Socket.IO.'
                : 'Al guardar se envía PATCH con el partidoId requerido; la API conserva el jugador o pelota asociado al registro.'}
            </p>
          </section>

          <section className="card tracking-roster">
            <h2>Jugadores participantes</h2>
            {!players.length ? (
              <p className="tracking-empty">No se encontraron contratos activos en los equipos del partido.</p>
            ) : players.map((player) => {
              const isHome = Number(player.teamId) === Number(match.equipoLocalId);
              const position = latestPlayerPositions.find((item) => Number(item.jugadorId) === player.id);
              return (
                <button
                  className="tracking-roster-player"
                  key={player.id}
                  type="button"
                  onClick={() => position
                    ? selectPosition(position)
                    : startCreatePosition('jugador', player.id)}
                  disabled={!position && !canEdit}
                >
                  <i className={`tracking-legend-dot ${isHome ? 'is-home' : 'is-away'}`} />
                  <span>{player.name}<small>{player.teamName}</small></span>
                  <small>{position ? `${Number(position.x)}, ${Number(position.y)}` : 'Sin posición'}</small>
                </button>
              );
            })}
          </section>
        </aside>
      </div>

      <div className="tracking-bottom-grid">
        <section className="card tracking-history">
          <div className="tracking-section-heading">
            <div>
              <h2>Historial de posiciones</h2>
              <p>Registros de jugadores de los equipos participantes y de la pelota de este partido.</p>
            </div>
            <span className="badge badge-neutral">{positions.length}</span>
          </div>
          {!positions.length ? (
            <p className="tracking-empty">No hay registros en el historial para mostrar.</p>
          ) : (
            <div className="tracking-history-list">
              {positions.slice(0, 12).map((position) => {
                const player = playerById.get(Number(position.jugadorId));
                const positionOwner = position.jugadorId == null && position.pelotaId != null
                  ? `Pelota #${position.pelotaId}`
                  : player?.name || `Jugador #${position.jugadorId}`;
                return (
                  <div className="tracking-history-row" key={position.id}>
                    <span className="tracking-history-player">{positionOwner}</span>
                    <span>X {Number(position.x)} · Y {Number(position.y)}</span>
                    <time>{position.momento ? new Date(position.momento).toLocaleString() : 'Sin fecha'}</time>
                  </div>
                );
              })}
            </div>
          )}
          <p className="tracking-history-note">
            El API actual no guarda `partidoId` en las posiciones históricas; por eso el historial se acota usando la plantilla y la pelota asociadas al partido.
          </p>
        </section>

        <section className="card tracking-annotations">
          <div className="tracking-section-heading">
            <div>
              <h2>Anotaciones en vivo</h2>
              <p>El marcador se actualiza al recibir el evento del partido.</p>
            </div>
            <span className="badge badge-neutral">{annotations.length}</span>
          </div>
          {!annotations.length ? (
            <p className="tracking-empty">Este partido todavía no tiene anotaciones.</p>
          ) : (
            <div className="tracking-annotation-list">
              {annotations.slice(0, 8).map((annotation) => (
                <article key={annotation.id}>
                  <strong>{annotation.minuto ?? '—'}' · {annotation.tipo || 'Anotación'}</strong>
                  <span>{getAnnotationPlayerName(annotation)}</span>
                  {annotation.descripcion && <p>{annotation.descripcion}</p>}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

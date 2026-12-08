import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Heart, RefreshCw, Search, Shield, UserRound, Users } from 'lucide-react';
import { aficionadosApi, equiposApi } from '../../api/client';
import { useToast } from '../../components/common/Toast';
import './FavoriteTeamsPage.css';

const unwrapData = (response) => response?.data ?? response;

const getRecords = (response, collectionKeys = []) => {
  const data = unwrapData(response);
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.content)) return data.content;
  const collection = collectionKeys.find((key) => Array.isArray(data[key]));
  return collection ? data[collection] : [data];
};

const getAssociationTeamId = (association) =>
  Number(association.equipoId ?? association.equipo?.id);

const getAssociationTeam = (association, teamsById) =>
  association.equipo || teamsById.get(getAssociationTeamId(association));

export default function FavoriteTeamsPage() {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [teams, setTeams] = useState([]);
  const [followedTeams, setFollowedTeams] = useState([]);
  const [pendingTeamId, setPendingTeamId] = useState(null);
  const [search, setSearch] = useState('');
  const [loadError, setLoadError] = useState('');

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setLoadError('');
    try {
      const [teamsResult, followedResult] = await Promise.allSettled([
        equiposApi.getAll(),
        aficionadosApi.getMyTeams(),
      ]);

      if (teamsResult.status === 'fulfilled') {
        setTeams(getRecords(teamsResult.value, ['equipos']));
      } else {
        setLoadError(
          teamsResult.reason?.message || 'No se pudieron consultar los equipos.',
        );
      }

      if (followedResult.status === 'fulfilled') {
        setFollowedTeams(
          getRecords(followedResult.value, ['equipos', 'aficionadosEquipos']),
        );
      } else {
        setLoadError(
          followedResult.reason?.message ||
            'No se pudieron consultar tus equipos seguidos.',
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const teamsById = useMemo(
    () => new Map(teams.map((team) => [Number(team.id), team])),
    [teams],
  );
  const followedIds = useMemo(
    () => new Set(followedTeams.map(getAssociationTeamId)),
    [followedTeams],
  );
  const availableTeams = useMemo(
    () => teams.filter((team) => team.activo !== false && !followedIds.has(Number(team.id))),
    [teams, followedIds],
  );
  const myTeams = useMemo(
    () =>
      followedTeams
        .map((association) => ({
          association,
          team: getAssociationTeam(association, teamsById),
        }))
        .filter(({ team }) => team),
    [followedTeams, teamsById],
  );
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const filteredAvailable = availableTeams.filter((team) =>
    `${team.nombre || ''} ${team.siglas || ''} ${team.ciudad || ''} ${team.pais || ''}`
      .toLocaleLowerCase()
      .includes(normalizedSearch),
  );
  const filteredFollowed = myTeams.filter(({ team }) =>
    `${team.nombre || ''} ${team.siglas || ''} ${team.ciudad || ''} ${team.pais || ''}`
      .toLocaleLowerCase()
      .includes(normalizedSearch),
  );

  const toggleFollow = async (team, isFollowing) => {
    setPendingTeamId(Number(team.id));
    try {
      if (isFollowing) {
        await aficionadosApi.unfollowTeam(team.id);
        setFollowedTeams((current) =>
          current.filter((association) => getAssociationTeamId(association) !== Number(team.id)),
        );
        showToast(`Dejaste de seguir a ${team.nombre}.`, 'success');
      } else {
        const association = await aficionadosApi.followTeam(team.id);
        setFollowedTeams((current) => [...current, association]);
        showToast(`Ahora sigues a ${team.nombre}.`, 'success');
      }
    } catch (error) {
      showToast(error.message || 'No se pudo actualizar el equipo seguido.', 'error');
    } finally {
      setPendingTeamId(null);
    }
  };

  const renderTeamCard = (team, isFollowing, association) => (
    <article className="favorite-team-card" key={team.id}>
      <div className="favorite-team-identity">
        <span className="favorite-team-mark" aria-hidden="true">
          {team.siglas || <Shield size={22} />}
        </span>
        <div className="favorite-team-copy">
          <h4>{team.nombre || `Equipo #${team.id}`}</h4>
          <p>{[team.ciudad, team.pais].filter(Boolean).join(' · ') || 'Ubicación no especificada'}</p>
        </div>
      </div>
      <div className="favorite-team-meta">
        <span>{team.activo === false ? 'Equipo inactivo' : team.siglas || 'Equipo'}</span>
        {association?.fechaAsociacion && (
          <span>Siguiendo desde {String(association.fechaAsociacion).split('T')[0]}</span>
        )}
      </div>
      <button
        type="button"
        className={`btn ${isFollowing ? 'btn-secondary' : 'btn-primary'} favorite-team-action`}
        onClick={() => toggleFollow(team, isFollowing)}
        disabled={pendingTeamId === Number(team.id)}
      >
        {pendingTeamId === Number(team.id)
          ? 'Actualizando...'
          : isFollowing
            ? <><Heart size={16} fill="currentColor" /> Dejar de seguir</>
            : <><Heart size={16} /> Seguir equipo</>}
      </button>
    </article>
  );

  if (loading) {
    return (
      <div className="favorite-teams-loading" role="status">
        <span className="spinner" />
        <span>Cargando tus equipos...</span>
      </div>
    );
  }

  return (
    <div className="favorite-teams-page">
      <header className="favorite-teams-heading">
        <div>
          <span className="favorite-teams-eyebrow"><Heart size={15} /> PERSONALIZA TU EXPERIENCIA</span>
          <h2>Mis equipos</h2>
          <p>Sigue a tus equipos favoritos y tenlos siempre a mano.</p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={refresh}
          disabled={refreshing}
        >
          <RefreshCw size={17} className={refreshing ? 'favorite-teams-spin' : ''} />
          {refreshing ? 'Actualizando...' : 'Actualizar'}
        </button>
      </header>

      {loadError && <div className="favorite-teams-error" role="alert">{loadError}</div>}

      <div className="favorite-teams-toolbar">
        <label className="favorite-teams-search">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Buscar equipos</span>
          <input
            type="search"
            placeholder="Buscar por equipo o ubicación..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="favorite-teams-count">
          <Users size={17} />
          <span>{followedTeams.length} {followedTeams.length === 1 ? 'equipo seguido' : 'equipos seguidos'}</span>
        </div>
      </div>

      <section className="favorite-teams-section">
        <div className="favorite-teams-section-heading">
          <div>
            <h3><Heart size={18} /> Los que sigues</h3>
            <p>Tus equipos de interés.</p>
          </div>
          <span className="favorite-teams-badge">{filteredFollowed.length}</span>
        </div>
        {filteredFollowed.length ? (
          <div className="favorite-teams-grid">
            {filteredFollowed.map(({ association, team }) =>
              renderTeamCard(team, true, association),
            )}
          </div>
        ) : (
          <div className="favorite-teams-empty">
            <UserRound size={22} />
            <span>{followedTeams.length ? 'No hay equipos que coincidan con la búsqueda.' : 'Todavía no sigues ningún equipo.'}</span>
          </div>
        )}
      </section>

      <section className="favorite-teams-section">
        <div className="favorite-teams-section-heading">
          <div>
            <h3><Users size={18} /> Descubrir equipos</h3>
            <p>Elige equipos activos para agregarlos a tu lista.</p>
          </div>
          <span className="favorite-teams-badge">{filteredAvailable.length}</span>
        </div>
        {filteredAvailable.length ? (
          <div className="favorite-teams-grid">
            {filteredAvailable.map((team) => renderTeamCard(team, false))}
          </div>
        ) : (
          <div className="favorite-teams-empty">
            <Shield size={22} />
            <span>{availableTeams.length ? 'No hay equipos que coincidan con la búsqueda.' : 'Ya sigues todos los equipos disponibles.'}</span>
          </div>
        )}
      </section>
    </div>
  );
}

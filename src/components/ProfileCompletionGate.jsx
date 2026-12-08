import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { registroPerfilesApi } from '../api/client';
import Modal from './common/Modal';

const initialForm = {
  tipoPerfil: 'AFICIONADO',
  nombres: '',
  apellidos: '',
  identificacion: '',
  tipoDocumento: 'CC',
  telefono: '',
  numeroCamiseta: '',
  nacionalidad: '',
};

function LoadingScreen({ message }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        background: '#0a0f1e',
      }}
    >
      <div className="spinner spinner-lg" />
      <span style={{ color: 'var(--text-secondary)' }}>{message}</span>
    </div>
  );
}

export default function ProfileCompletionGate({ children }) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [profileRequired, setProfileRequired] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [form, setForm] = useState(initialForm);

  const checkProfile = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const status = await registroPerfilesApi.getStatus();
      if (
        typeof status?.hasProfile !== 'boolean' ||
        typeof status?.hasAficionado !== 'boolean' ||
        typeof status?.hasJugador !== 'boolean'
      ) {
        throw new Error('El servicio devolvió un estado de perfil inválido.');
      }
      setProfileRequired(!status.hasProfile);
    } catch (error) {
      setLoadError(error.message || 'No se pudo verificar tu perfil.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkProfile();
  }, [checkProfile]);

  const updateField = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSaveError('');

    const profileData = {
      tipoPerfil: form.tipoPerfil,
      nombres: form.nombres.trim(),
      apellidos: form.apellidos.trim(),
      identificacion: form.identificacion.trim(),
      ...(form.tipoPerfil !== 'JUGADOR' && {
        tipoDocumento: form.tipoDocumento,
        telefono: form.telefono.trim(),
      }),
      ...(form.tipoPerfil !== 'AFICIONADO' && {
        numeroCamiseta: form.numeroCamiseta
          ? Number(form.numeroCamiseta)
          : undefined,
        nacionalidad: form.nacionalidad.trim() || undefined,
      }),
    };

    setSaving(true);
    try {
      await registroPerfilesApi.register(profileData);
      setProfileRequired(false);
    } catch (error) {
      setSaveError(error.message || 'No se pudo completar el registro del perfil.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <LoadingScreen message="Verificando tus perfiles..." />;
  }

  if (loadError) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          background: '#0a0f1e',
        }}
      >
        <section style={{ width: '100%', maxWidth: 480, padding: 28, borderRadius: 16, background: '#111827', border: '1px solid #1e3a5f' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#fca5a5' }}>
            <AlertCircle size={20} />
            <strong>No pudimos verificar tu perfil</strong>
          </div>
          <p style={{ color: 'var(--text-secondary)', lineHeight: 1.5 }}>{loadError}</p>
          <button type="button" className="btn btn-primary" onClick={checkProfile}>
            <RefreshCw size={16} /> Reintentar
          </button>
        </section>
      </div>
    );
  }

  if (!profileRequired) return children;

  const hasFan = form.tipoPerfil !== 'JUGADOR';
  const hasPlayer = form.tipoPerfil !== 'AFICIONADO';

  return (
    <Modal
      isOpen
      canClose={false}
      onClose={() => {}}
      title="Completa tu perfil deportivo"
      maxWidth="640px"
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          Antes de continuar, elige el perfil que usarás y completa tus datos. Si ya existe una ficha de jugador con tu identificación, la vincularemos a esta cuenta.
        </p>

        <div>
          <label htmlFor="profile-kind">Tipo de perfil</label>
          <select
            id="profile-kind"
            value={form.tipoPerfil}
            onChange={(event) => updateField('tipoPerfil', event.target.value)}
          >
            <option value="AFICIONADO">Aficionado</option>
            <option value="JUGADOR">Jugador</option>
            <option value="AMBOS">Aficionado y jugador</option>
          </select>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <label htmlFor="profile-first-name">Nombres</label>
            <input
              id="profile-first-name"
              required
              maxLength={100}
              value={form.nombres}
              onChange={(event) => updateField('nombres', event.target.value)}
              autoComplete="given-name"
            />
          </div>
          <div>
            <label htmlFor="profile-last-name">Apellidos</label>
            <input
              id="profile-last-name"
              required
              maxLength={100}
              value={form.apellidos}
              onChange={(event) => updateField('apellidos', event.target.value)}
              autoComplete="family-name"
            />
          </div>
        </div>

        <div>
          <label htmlFor="profile-identification">Número de identificación</label>
          <input
            id="profile-identification"
            required
            maxLength={30}
            value={form.identificacion}
            onChange={(event) => updateField('identificacion', event.target.value)}
          />
        </div>

        {hasFan && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="profile-document-type">Tipo de documento</label>
              <select
                id="profile-document-type"
                required
                value={form.tipoDocumento}
                onChange={(event) => updateField('tipoDocumento', event.target.value)}
              >
                <option value="CC">Cédula de ciudadanía</option>
                <option value="CE">Cédula de extranjería</option>
                <option value="TI">Tarjeta de identidad</option>
                <option value="PASAPORTE">Pasaporte</option>
              </select>
            </div>
            <div>
              <label htmlFor="profile-phone">Teléfono</label>
              <input
                id="profile-phone"
                required
                maxLength={30}
                value={form.telefono}
                onChange={(event) => updateField('telefono', event.target.value)}
                autoComplete="tel"
              />
            </div>
          </div>
        )}

        {hasPlayer && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="profile-jersey">Número de camiseta (si no existe ficha)</label>
              <input
                id="profile-jersey"
                type="number"
                min="1"
                step="1"
                value={form.numeroCamiseta}
                onChange={(event) => updateField('numeroCamiseta', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="profile-nationality">Nacionalidad (si no existe ficha)</label>
              <input
                id="profile-nationality"
                maxLength={50}
                value={form.nacionalidad}
                onChange={(event) => updateField('nacionalidad', event.target.value)}
                autoComplete="country-name"
              />
            </div>
          </div>
        )}

        {saveError && (
          <div role="alert" style={{ color: '#fca5a5', lineHeight: 1.4 }}>
            {saveError}
          </div>
        )}

        <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>
          {saving ? 'Guardando perfil...' : 'Guardar y continuar'}
        </button>
      </form>
    </Modal>
  );
}

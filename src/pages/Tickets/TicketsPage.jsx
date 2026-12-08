import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, Clock3, RefreshCw, Ticket } from "lucide-react";
import { boletosApi } from "../../api/client";
import { useToast } from "../../components/common/Toast";
import "./TicketsPage.css";

let checkoutSdkPromise;
const PENDING_PAYMENT_STORAGE_KEY = "onefutbol.pendingTicketPayment";

const unwrapData = (response) => response?.data ?? response;

const readPendingPayment = () => {
  const storedPayment = sessionStorage.getItem(PENDING_PAYMENT_STORAGE_KEY);
  if (!storedPayment) return null;

  try {
    const payment = JSON.parse(storedPayment);
    if (
      Number.isInteger(Number(payment?.ticketId)) &&
      Number(payment.ticketId) > 0 &&
      typeof payment.sessionId === "string" &&
      payment.sessionId.length > 0 &&
      typeof payment.testMode === "boolean"
    ) {
      return {
        ticketId: Number(payment.ticketId),
        sessionId: payment.sessionId,
        testMode: payment.testMode,
      };
    }
  } catch {
    sessionStorage.removeItem(PENDING_PAYMENT_STORAGE_KEY);
    return null;
  }

  sessionStorage.removeItem(PENDING_PAYMENT_STORAGE_KEY);
  return null;
};

const getRecords = (response, collectionKeys = []) => {
  const data = unwrapData(response);
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  if (Array.isArray(data.content)) return data.content;
  const collection = collectionKeys.find((key) => Array.isArray(data[key]));
  return collection ? data[collection] : [data];
};

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("es-CO", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date)
    : "Fecha no disponible";
};

const money = (value) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);

const loadCheckoutSdk = () => {
  if (window.ePayco?.checkout) return Promise.resolve();
  if (checkoutSdkPromise) return checkoutSdkPromise;

  checkoutSdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.epayco.co/checkout-v2.js";
    script.async = true;
    script.onload = () => {
      if (window.ePayco?.checkout) {
        resolve();
      } else {
        checkoutSdkPromise = null;
        reject(new Error("No se pudo inicializar el checkout de ePayco."));
      }
    };
    script.onerror = () => {
      checkoutSdkPromise = null;
      reject(new Error("No se pudo cargar el checkout de ePayco."));
    };
    document.body.appendChild(script);
  });

  return checkoutSdkPromise;
};

const ticketStatus = (status) => {
  const labels = {
    COMPRADO: "Pago confirmado",
    PENDIENTE_PAGO: "Pago pendiente",
    PAGO_FALLIDO: "Pago no completado",
    PAGO_EXPIRADO: "Reserva vencida",
    ANULADO: "Pago anulado",
  };
  return labels[String(status || "").toUpperCase()] || status || "Sin estado";
};

export default function TicketsPage() {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [matches, setMatches] = useState([]);
  const [selectedMatchId, setSelectedMatchId] = useState("");
  const [localities, setLocalities] = useState([]);
  const [selectedLocalityId, setSelectedLocalityId] = useState("");
  const [tickets, setTickets] = useState([]);
  const [payment, setPayment] = useState(readPendingPayment);
  const [paymentNotice, setPaymentNotice] = useState("");
  const [loadError, setLoadError] = useState("");

  const selectedMatch = useMemo(
    () => matches.find((match) => Number(match.id) === Number(selectedMatchId)),
    [matches, selectedMatchId],
  );
  const selectedLocality = useMemo(
    () =>
      localities.find(
        (locality) => Number(locality.id) === Number(selectedLocalityId),
      ),
    [localities, selectedLocalityId],
  );

  const refreshMyTickets = useCallback(async () => {
    const response = await boletosApi.getMine();
    const records = getRecords(response, ["boletos", "tickets"]);
    setTickets(records);
    return records;
  }, []);

  const refreshPage = useCallback(async () => {
    setRefreshing(true);
    setLoadError("");
    try {
      const [matchesResult, ticketsResult] = await Promise.allSettled([
        boletosApi.getAvailableMatches(),
        refreshMyTickets(),
      ]);
      if (matchesResult.status === "fulfilled") {
        const available = getRecords(matchesResult.value, ["partidos"]);
        setMatches(available);
        setSelectedMatchId((current) =>
          available.some((match) => String(match.id) === String(current))
            ? current
            : String(available[0]?.id ?? ""),
        );
      } else {
        setLoadError(
          matchesResult.reason?.message ||
            "No se pudieron consultar los partidos disponibles.",
        );
      }
      if (ticketsResult.status === "rejected") {
        setLoadError(
          ticketsResult.reason?.message ||
            "No se pudo cargar el historial de entradas.",
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [refreshMyTickets]);

  useEffect(() => {
    refreshPage();
  }, [refreshPage]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("ref_payco")) {
      setPaymentNotice(
        "Regresaste de ePayco. Estamos esperando la confirmación segura del servidor.",
      );
    }
  }, []);

  useEffect(() => {
    if (!selectedMatchId) {
      setLocalities([]);
      setSelectedLocalityId("");
      return undefined;
    }
    let active = true;
    setLocalities([]);
    setSelectedLocalityId("");
    boletosApi
      .getAvailableLocalities(selectedMatchId)
      .then((response) => {
        if (!active) return;
        const available = getRecords(response, ["localidades"]);
        setLocalities(available);
        setSelectedLocalityId(String(available[0]?.id ?? ""));
      })
      .catch((error) => {
        if (active) {
          setLoadError(
            error.message || "No se pudieron cargar las localidades.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [selectedMatchId]);

  useEffect(() => {
    if (!payment?.ticketId) return undefined;
    let active = true;
    let timeoutId;
    let attempts = 0;

    const checkPayment = async () => {
      try {
        const records = await refreshMyTickets();
        if (!active) return;
        const ticket = records.find(
          (item) => Number(item.id) === Number(payment.ticketId),
        );
        if (ticket && ticket.estado !== "PENDIENTE_PAGO") {
          if (ticket.estado === "COMPRADO") {
            setPaymentNotice(
              "Pago confirmado por ePayco. Tu entrada aparece en el historial.",
            );
          } else {
            setPaymentNotice(
              `El pago terminó con estado: ${ticketStatus(ticket.estado)}.`,
            );
          }
          sessionStorage.removeItem(PENDING_PAYMENT_STORAGE_KEY);
          setPayment(null);
          return;
        }
        setPaymentNotice(
          "Esperando confirmación segura de ePayco. No cierres el historial de esta compra.",
        );
      } catch (error) {
        if (active) {
          setPaymentNotice(
            error.message ||
              "No se pudo consultar el estado del pago. Puedes actualizarlo manualmente.",
          );
        }
      }

      attempts += 1;
      if (active && attempts < 200) {
        timeoutId = window.setTimeout(checkPayment, 3000);
      } else if (active) {
        setPaymentNotice(
          "El pago sigue pendiente de confirmación. Actualiza el historial antes de volver a comprar.",
        );
        sessionStorage.removeItem(PENDING_PAYMENT_STORAGE_KEY);
        setPayment(null);
      }
    };

    timeoutId = window.setTimeout(checkPayment, 2500);
    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [payment?.ticketId, refreshMyTickets]);

  const openCheckout = async () => {
    if (!payment) return;
    try {
      await openCheckoutFor(payment);
    } catch (error) {
      showToast(error.message || "No se pudo abrir el checkout.", "error");
    }
  };

  const handlePurchase = async () => {
    if (!selectedMatchId || !selectedLocalityId || saving) return;
    setSaving(true);
    setPaymentNotice("");
    let newPayment;
    try {
      const response = unwrapData(
        await boletosApi.purchase({
          partidoId: Number(selectedMatchId),
          localidadId: Number(selectedLocalityId),
        }),
      );
      newPayment = {
        ticketId: response.boleto.id,
        sessionId: response.pago.sessionId,
        testMode: response.pago.modoPrueba,
      };
      sessionStorage.setItem(
        PENDING_PAYMENT_STORAGE_KEY,
        JSON.stringify(newPayment),
      );
      setPayment(newPayment);
      setPaymentNotice(
        "Reserva creada. Completa el pago en ePayco; solo la confirmación del servidor marcará la entrada como comprada.",
      );
    } catch (error) {
      showToast(error.message || "No se pudo iniciar la compra.", "error");
      setSaving(false);
      return;
    }

    try {
      await openCheckoutFor(newPayment);
    } catch (error) {
      showToast(error.message || "No se pudo abrir el checkout.", "error");
    } finally {
      setSaving(false);
    }
  };

  const openCheckoutFor = async (newPayment) => {
    await loadCheckoutSdk();
    const checkout = window.ePayco.checkout.configure({
      sessionId: newPayment.sessionId,
      type: "standard",
      test: newPayment.testMode,
    });
    checkout.open();
  };

  if (loading) {
    return (
      <div className="tickets-page-loading">
        <span className="spinner spinner-lg" /> Cargando entradas...
      </div>
    );
  }

  return (
    <section className="tickets-page">
      <header className="tickets-page-heading">
        <div>
          <span className="eyebrow">
            <Ticket size={16} /> Venta de entradas
          </span>
          <h2>Compra tus entradas</h2>
          <p>
            Selecciona un partido y localidad; el precio y la disponibilidad se
            validan en el servidor.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={refreshPage}
          disabled={refreshing}
        >
          <RefreshCw size={16} /> Actualizar
        </button>
      </header>

      {loadError && (
        <div className="tickets-alert tickets-alert-error" role="alert">
          {loadError}
        </div>
      )}
      {paymentNotice && (
        <div className="tickets-alert tickets-alert-info" role="status">
          {paymentNotice}
        </div>
      )}

      <div className="tickets-content-grid">
        <section className="tickets-card">
          <div className="tickets-section-title">
            <div>
              <CalendarDays size={18} />
              <h3>Partidos disponibles</h3>
            </div>
            <span>{matches.length} disponibles</span>
          </div>
          {!matches.length ? (
            <p className="tickets-empty">
              No hay partidos con venta de entradas habilitada.
            </p>
          ) : (
            <label>
              Partido
              <select
                value={selectedMatchId}
                onChange={(event) => setSelectedMatchId(event.target.value)}
              >
                {matches.map((match) => (
                  <option key={match.id} value={match.id}>
                    {match.equipoLocalNombre ||
                      `Equipo #${match.equipoLocalId ?? "—"}`}
                    {" vs "}
                    {match.equipoVisitanteNombre ||
                      `Equipo #${match.equipoVisitanteId ?? "—"}`}
                    {" · "}
                    {formatDate(match.fechaHora)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {selectedMatch && (
            <div className="ticket-match-summary">
              <strong>
                {selectedMatch.equipoLocalNombre ||
                  `Equipo #${selectedMatch.equipoLocalId ?? "—"}`}
                {" vs "}
                {selectedMatch.equipoVisitanteNombre ||
                  `Equipo #${selectedMatch.equipoVisitanteId ?? "—"}`}
              </strong>
              <span>{formatDate(selectedMatch.fechaHora)}</span>
            </div>
          )}

          <div className="tickets-section-title">
            <div>
              <Ticket size={18} />
              <h3>Localidades</h3>
            </div>
            <span>{localities.length} con disponibilidad</span>
          </div>
          {!matches.length ? null : !localities.length ? (
            <p className="tickets-empty">
              No hay localidades disponibles para este partido.
            </p>
          ) : (
            <div className="ticket-locality-list">
              {localities.map((locality) => (
                <button
                  type="button"
                  className={`ticket-locality${String(locality.id) === String(selectedLocalityId) ? " selected" : ""}`}
                  key={locality.id}
                  onClick={() => setSelectedLocalityId(String(locality.id))}
                  aria-pressed={
                    String(locality.id) === String(selectedLocalityId)
                  }
                >
                  <span>
                    <strong>{locality.nombre}</strong>
                    <small>{locality.disponibles} entradas disponibles</small>
                  </span>
                  <b>{money(locality.precioBase)}</b>
                </button>
              ))}
            </div>
          )}

          {selectedLocality && Number(selectedLocality.precioBase) <= 0 && (
            <p className="tickets-alert tickets-alert-error">
              Esta localidad no tiene un precio configurado para el pago
              electrónico.
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary ticket-purchase-button"
            disabled={
              !selectedLocality ||
              Number(selectedLocality.precioBase) <= 0 ||
              saving ||
              Boolean(payment)
            }
            onClick={handlePurchase}
          >
            {saving ? "Iniciando pago..." : "Continuar a ePayco"}
          </button>
          {payment && (
            <button
              type="button"
              className="btn btn-secondary ticket-purchase-button"
              onClick={openCheckout}
            >
              Volver a abrir el checkout
            </button>
          )}
        </section>

        <section className="tickets-card">
          <div className="tickets-section-title">
            <div>
              <Clock3 size={18} />
              <h3>Mis entradas</h3>
            </div>
            <span>{tickets.length} registros</span>
          </div>
          {!tickets.length ? (
            <p className="tickets-empty">Aún no tienes entradas registradas.</p>
          ) : (
            <div className="ticket-history-list">
              {tickets.map((ticket) => (
                <article className="ticket-history-item" key={ticket.id}>
                  <div className="ticket-history-heading">
                    <strong>Entrada #{ticket.id}</strong>
                    <span
                      className={`ticket-status ticket-status-${String(ticket.estado).toLowerCase()}`}
                    >
                      {ticketStatus(ticket.estado)}
                    </span>
                  </div>
                  <span>Código: {ticket.codigo}</span>
                  <span>
                    Partido #{ticket.partidoId} · Localidad #
                    {ticket.localidadId}
                  </span>
                  <span>{formatDate(ticket.fechaCompra)}</span>
                  <b>{money(ticket.precio)}</b>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Database,
  Lock,
  Scale,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

const CORREO_PRIVACIDAD =
  import.meta.env.VITE_PRIVACY_EMAIL || 'privacidad@rentasimple.app';

const claseTitulo = 'mt-8 text-lg font-semibold tracking-tight text-slate-100';
const claseTexto = 'mt-2 text-sm leading-relaxed text-slate-300';
const claseLista = 'mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-300';

export default function PrivacidadPage() {
  const { isAuthenticated } = useAuth();
  const destino = isAuthenticated ? '/dashboard' : '/login';

  return (
    <div className="min-h-svh bg-slate-950 px-4 py-10 text-slate-100 sm:px-6">
      <div className="mx-auto w-full max-w-4xl">
        <Link
          to={destino}
          className="inline-flex items-center gap-2 rounded-lg text-sm font-medium text-emerald-400 outline-none transition-colors hover:text-emerald-300 focus-visible:ring-2 focus-visible:ring-emerald-500/60"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {isAuthenticated ? 'Volver al panel' : 'Volver al inicio de sesión'}
        </Link>

        <header className="mt-6 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-2xl shadow-black/30 backdrop-blur-xl sm:p-8">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <ShieldCheck size={14} aria-hidden="true" />
            Ley 25.326 de Protección de Datos Personales
          </span>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Política de Privacidad
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Última actualización: noviembre de 2026.
          </p>
          <p className={claseTexto}>
            Esta política explica qué datos personales trata RentaSimple, para
            qué los usa, con quién los comparte y cómo podés ejercer tus
            derechos. Está redactada en lenguaje claro y complementa los
            Términos de Uso del servicio.
          </p>
        </header>

        <main className="mt-6 rounded-2xl border border-slate-800/80 bg-slate-900/40 p-6 sm:p-8">
          <section aria-labelledby="responsable">
            <h2 id="responsable" className={claseTitulo}>
              1. Responsable y alcance
            </h2>
            <p className={claseTexto}>
              RentaSimple es una plataforma de gestión administrativa de
              alquileres. Cuando una inmobiliaria o un propietario particular
              carga datos de sus inquilinos, la administración usuaria actúa
              como <strong className="text-slate-100">responsable de la base de datos</strong> y
              RentaSimple como <strong className="text-slate-100">encargada del tratamiento</strong>,
              tratándolos únicamente para prestar el servicio y siguiendo sus
              instrucciones.
            </p>
            <p className={claseTexto}>
              Respecto de los datos de las personas usuarias del sistema
              (nombre, usuario, correo y rol), RentaSimple es responsable de su
              tratamiento.
            </p>
          </section>

          <section aria-labelledby="datos">
            <h2 id="datos" className={claseTitulo}>
              2. Qué datos tratamos
            </h2>
            <ul className={claseLista}>
              <li>Datos de la cuenta y de las personas usuarias: nombre, usuario, correo electrónico, rol y estado.</li>
              <li>Datos de propietarios: nombre, DNI/CUIT, correo, teléfono, CBU/alias y notas operativas.</li>
              <li>Datos de inquilinos: nombre, apellido, DNI, correo y teléfono.</li>
              <li>Datos de propiedades, contratos, pagos, depósitos y comprobantes.</li>
              <li>Archivos adjuntos del contrato firmado, cuando la administración los carga.</li>
              <li>Registros técnicos de seguridad: fecha, IP y usuario en eventos de autenticación y errores.</li>
            </ul>
          </section>

          <section aria-labelledby="finalidad">
            <h2 id="finalidad" className={claseTitulo}>
              3. Para qué usamos los datos
            </h2>
            <p className={claseTexto}>
              La finalidad es exclusivamente la gestión administrativa de
              alquileres: altas y bajas de propiedades, contratos, inquilinos y
              propietarios; liquidación de cánones, expensas, mora y depósitos;
              emisión de recibos y liquidaciones; recordatorios de pago y
              comunicaciones necesarias para el servicio.
            </p>
            <p className={claseTexto}>
              No usamos los datos para publicidad de terceros ni para elaborar
              perfiles comerciales. Tampoco los vendemos.
            </p>
          </section>

          <section aria-labelledby="legitimacion">
            <h2 id="legitimacion" className={claseTitulo}>
              4. Legitimación y declaración del usuario propietario
            </h2>
            <p className={claseTexto}>
              El tratamiento se apoya en la relación contractual del servicio y
              en la relación contractual de alquiler que vincula a la
              administración usuaria con sus inquilinos y propietarios.
            </p>
            <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-4">
              <p className="flex items-start gap-2 text-sm leading-relaxed text-amber-200">
                <Scale size={17} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                <span>
                  <strong className="font-semibold">Declaración del usuario propietario:</strong>{' '}
                  al cargar datos de terceros, declarás que contás con
                  legitimación contractual o legal suficiente para hacerlo y
                  que informaste a las personas titulares sobre esta
                  plataforma. Si no contás con esa legitimación, no debés
                  cargar los datos.
                </span>
              </p>
            </div>
          </section>

          <section aria-labelledby="sensibles">
            <h2 id="sensibles" className={claseTitulo}>
              5. Datos sensibles
            </h2>
            <p className={claseTexto}>
              No incluyas en los campos de texto libre datos sensibles:
              información de salud, ideología, religión, vida sexual,
              antecedentes penales o cualquier dato ajeno al contrato. Si
              necesitás registrar una situación especial, hacelo por un canal
              separado y con la base legal correspondiente.
            </p>
          </section>

          <section aria-labelledby="encargados">
            <h2 id="encargados" className={claseTitulo}>
              6. Encargados y proveedores de infraestructura
            </h2>
            <p className={claseTexto}>
              Para prestar el servicio nos apoyamos en proveedores que tratan
              datos por cuenta y orden nuestra, con medidas de seguridad y
              acuerdos de confidencialidad:
            </p>
            <ul className={claseLista}>
              <li><strong className="text-slate-100">Render</strong>: alojamiento del backend y ejecución de la API.</li>
              <li><strong className="text-slate-100">Vercel</strong>: alojamiento y entrega del frontend.</li>
              <li><strong className="text-slate-100">TiDB Serverless</strong>: base de datos gestionada.</li>
              <li><strong className="text-slate-100">Resend</strong>: envío de correos transaccionales (recuperación de clave y recordatorios).</li>
              <li><strong className="text-slate-100">Mercado Pago</strong>: generación de enlaces de cobro cuando la administración lo habilita.</li>
              <li><strong className="text-slate-100">Cloudinary</strong>: almacenamiento de copias digitalizadas de contratos, cuando se configura la nube.</li>
            </ul>
            <p className={claseTexto}>
              Algunos de estos proveedores pueden estar radicados fuera de
              Argentina. En esos casos la transferencia internacional se realiza
              para la ejecución del servicio contratado y con las garantías
              contractuales correspondientes. Si querés conocer el detalle,
              escribinos al correo de contacto.
            </p>
          </section>

          <section aria-labelledby="conservacion">
            <h2 id="conservacion" className={claseTitulo}>
              7. Conservación y supresión
            </h2>
            <p className={claseTexto}>
              Conservamos los datos mientras la cuenta esté activa y sean
              necesarios para la gestión. Cuando la administración elimina su
              cuenta desde <strong className="text-slate-100">Mi perfil</strong>, se borran en
              cascada sus propiedades, propietarios, inquilinos, contratos y
              pagos.
            </p>
            <p className={claseTexto}>
              Algunos registros pueden conservarse por obligaciones contables,
              impositivas o legales, o en copias de respaldo por un plazo
              limitado. Los enlaces públicos de recibos tienen una vigencia
              máxima de 30 días y el DNI se muestra enmascarado.
            </p>
          </section>

          <section aria-labelledby="seguridad">
            <h2 id="seguridad" className={claseTitulo}>
              8. Seguridad
            </h2>
            <ul className={claseLista}>
              <li>Contraseñas almacenadas con hash, nunca en texto plano.</li>
              <li>Sesiones con token firmado, expiración y revocación en el servidor.</li>
              <li>Aislamiento estricto de los datos por cuenta y control de roles.</li>
              <li>Comunicaciones cifradas mediante HTTPS.</li>
              <li>Enmascarado del DNI en los recibos compartidos por enlace público.</li>
              <li>Registros de seguridad con enmascarado de credenciales y tokens.</li>
            </ul>
          </section>

          <section aria-labelledby="derechos">
            <h2 id="derechos" className={claseTitulo}>
              9. Tus derechos ARCO
            </h2>
            <p className={claseTexto}>
              Como titular de los datos podés ejercer los derechos de{' '}
              <strong className="text-slate-100">Acceso, Rectificación, Cancelación/Supresión y Oposición</strong>{' '}
              previstos en la Ley 25.326:
            </p>
            <ul className={claseLista}>
              <li><strong className="text-slate-100">Acceso:</strong> saber qué datos tenemos y obtener una copia.</li>
              <li><strong className="text-slate-100">Rectificación:</strong> corregir datos inexactos o incompletos.</li>
              <li><strong className="text-slate-100">Cancelación/Supresión:</strong> pedir el borrado cuando corresponda.</li>
              <li><strong className="text-slate-100">Oposición:</strong> oponerte a un tratamiento determinado.</li>
            </ul>
            <p className={claseTexto}>
              Si sos administrador de una cuenta, podés eliminar la cuenta y
              todos sus datos desde <strong className="text-slate-100">Mi perfil → Privacidad y datos</strong>,
              con confirmación de contraseña. Para solicitar una copia de los
              datos, escribinos al correo de contacto. Si sos inquilino o
              propietario, contactá primero a la administración que cargó tus
              datos; RentaSimple la asistirá para responder tu pedido.
            </p>
            <p className={claseTexto}>
              También podés escribirnos a{' '}
              <a
                href={`mailto:${CORREO_PRIVACIDAD}`}
                className="font-medium text-emerald-400 underline-offset-2 hover:text-emerald-300 hover:underline"
              >
                {CORREO_PRIVACIDAD}
              </a>
              . Responderemos en los plazos previstos por la ley (10 días
              hábiles para acceso y 5 días hábiles para rectificación o
              supresión).
            </p>
          </section>

          <section aria-labelledby="contacto">
            <h2 id="contacto" className={claseTitulo}>
              10. Contacto y cambios
            </h2>
            <p className={claseTexto}>
              Ante cualquier consulta sobre esta política o sobre el tratamiento
              de tus datos, escribinos a{' '}
              <a
                href={`mailto:${CORREO_PRIVACIDAD}`}
                className="font-medium text-emerald-400 underline-offset-2 hover:text-emerald-300 hover:underline"
              >
                {CORREO_PRIVACIDAD}
              </a>
              . Si modificamos esta política, publicaremos la nueva versión en
              esta misma página con su fecha de actualización.
            </p>
            <p className="mt-4 text-xs leading-relaxed text-slate-500">
              Esta política es informativa y no reemplaza el asesoramiento legal
              que corresponda a cada administración usuaria.
            </p>
          </section>
        </main>

        <footer className="mt-8 flex flex-col items-center justify-between gap-3 border-t border-slate-800/80 pt-6 text-xs text-slate-500 sm:flex-row">
          <p className="m-0">© 2026 RentaSimple. Todos los derechos reservados.</p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <Database size={13} aria-hidden="true" /> Datos bajo tu control
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Lock size={13} aria-hidden="true" /> HTTPS
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Server size={13} aria-hidden="true" /> Infraestructura gestionada
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}

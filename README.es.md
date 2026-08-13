*[English](README.md) · **Español***

# FitBook — motor de IA (extracto de código)

Extracto de la capa de IA de **[FitBook](https://fitbook.cl)**, una PWA de
entrenamiento y nutrición en producción con un entrenador de IA integrado
("Wallace").

Este repositorio **no es el producto**. Es una porción escogida del código de
IA, publicada para que la ingeniería se pueda leer y para que los tests
unitarios se puedan ejecutar de verdad. La aplicación completa es privada.

```bash
npm install
npm test        # 20 tests, 2 suites
npm run typecheck
```

> Los comentarios del código están en español, que es el idioma en el que se
> escribió el proyecto.

---

## Por qué esta porción y no otra

Casi todo el código de IA que se enseña en un portafolio muestra lo mismo: una
llamada a una API que devuelve texto. Los problemas que deciden si una función
con LLM sobrevive al contacto con usuarios reales están en otro sitio —
**coste, modos de fallo, abuso y privacidad**. Este extracto es la parte de
FitBook donde se resuelven esos cuatro.

## Qué hay aquí

### `src/lib/ai/wallaceKb.ts` — recuperación (11 tests)

La base de conocimiento son 262 artículos etiquetados, unos 560 KB. Mandarla
entera en cada mensaje no es viable, así que se recuperan por palabra clave y
etiqueta los pocos artículos relevantes y solo esos llegan al prompt.

**Sin embeddings ni base vectorial, a propósito.** La KB ya está muy bien
etiquetada, así que el match por tags y título rinde bien; la contrapartida y el
camino de subida están escritos dentro del archivo en vez de quedar
sobreentendidos. La puntuación pondera por campo (tags 5, título 3, resumen 2,
cuerpo 1 — el cuerpo solo puntúa si el resumen no matcheó ya), y después aplica
umbral y top-k.

Lo que más merece la pena leer es el **glosario EN→ES**. La KB está escrita y
etiquetada en español, así que una pregunta en inglés no matchea nada por sí
sola: `protein` no aparece jamás en una etiqueta española. Cada token inglés
reconocido se expande al vocabulario real de la KB *antes* de puntuar. Los
comentarios además dejan constancia de lo que **no** puede entrar en esa tabla y
por qué: `lower back` y `upper back` se consultan token a token, así que la
frase llega ya partida y mapear las palabras sueltas sería peor que no mapearlas.

### `src/lib/ai/wallaceRouter.ts` — carga perezosa de contexto

Antes, cada mensaje cargaba todos los datos del usuario —rutinas, sesiones,
récords— aunque preguntara "¿qué es el RPE?". Este módulo mira los últimos
mensajes y decide qué secciones hacen falta de verdad; solo esas se consultan.
Una pregunta puramente teórica no toca la base de datos.

Es puro, sin I/O, así que se testea directo. Las listas de gatillos llevan
dentro los casos reales que se le escaparon a una versión anterior: *"¿cómo fue
mi última rutina de pierna?"* habla de sesiones pasadas sin usar ni una vez la
palabra "sesión".

### `src/lib/ai/wallaceHistory.ts` — historial de conversación (9 tests)

Guarda el intercambio con retención, acotado para que una conversación no pueda
crecer sin límite.

### `reference/api-chat-route.ts` — la orquestación

Solo lectura: depende de módulos de la aplicación que no se han extraído aquí,
así que no compila en este repositorio. Se incluye porque es donde todas las
piezas se juntan:

- **Failover multi-proveedor rankeado.** Cada proveedor lleva una *lista
  ordenada de modelos*. Google y Groq retiran modelos con frecuencia, y sus
  límites de cupo son **por modelo** — así que un 404, un 429 o un error de red
  cae al siguiente candidato dentro de la misma petición, en vez de matar el
  chat entero.
- **Degradación del prompt en tres niveles.** Si el prompt completo falla, se
  reintenta sin los datos personales del usuario (el sospechoso número uno
  cuando a una cuenta le falla siempre y a otra no) conservando el catálogo de
  ejercicios y la base de conocimiento; y solo entonces se cae a un prompt
  mínimo.
- **La cuota se consume antes de llamar al proveedor, y se devuelve si fallan
  todos.** Consumirla después dejaría pasar el gate a dos peticiones
  simultáneas. El precio de adelantarla es tener que devolverla, que es lo que
  hace el refund.
- **Timeout de conexión que se desarma al llegar las cabeceras.** Un
  `AbortSignal.timeout()` a secas seguiría armado durante todo el stream y
  cortaría la respuesta a mitad de vuelo.
- **Watchdog de inactividad.** Si el proveedor deja de mandar bytes durante 25s
  a mitad de stream, se cierra limpio con lo que llegó en lugar de dejar la
  respuesta colgada para siempre.
- **Validación estricta de la entrada antes del gate de cupo** — roles, tamaños
  y número de mensajes acotados, para que nadie inyecte un turno `system` ni
  queme la cuota con una petición malformada.
- Dos formas de SSE parseadas tras una sola interfaz (el
  `streamGenerateContent` nativo de Gemini y el formato compatible con OpenAI de
  Groq).

## Qué se ha dejado fuera a propósito

- **Los 262 artículos de la base de conocimiento.** Son el contenido curado, y
  son el activo de verdad.
- **El system prompt** y el constructor de contexto con los datos del usuario.
- Todo el resto del producto: registro de entrenamientos, constructor de
  rutinas, nutrición, cuentas de coach, panel de administración.

`src/lib/search.ts` contiene solo la normalización de texto que el router
necesita, no el buscador de ejercicios completo de FitBook.

## Sobre los tests

Las dos suites de aquí se ejecutan por sí solas. En la aplicación privada
completa hay **117 archivos de test**, y vale la pena explicar el enfoque
porque es justamente el sentido que tienen:

- Un test en verde no es evidencia. Se rompe la regla a propósito para
  comprobar que la prueba se pone roja, antes de fiarse del verde.
- Un test que calcula el valor esperado con la misma función que está probando
  pasa mientras las dos mitades se rompen a la vez. Ocurrió, se detectó, y la
  corrección fue que la prueba calculara su referencia por su cuenta.
- Cuando el comportamiento es visual o físico (tiempos de animación, desborde
  de píxeles, recortes), se verifica *midiendo* en un navegador real, no
  comprobando que la clase CSS esté puesta — una animación con el nombre mal
  escrito deja la clase intacta y no hace nada.

---

## Sobre el autor

**Gustavo Farias** — Full-Stack Developer & AI Application Engineer,
Cambridge, Waikato, Nueva Zelanda.

- Producto en vivo: **[fitbook.cl](https://fitbook.cl)**
- GitHub: [github.com/tavooooo](https://github.com/tavooooo)
- LinkedIn: [gustavo-farias-dev](https://linkedin.com/in/gustavo-farias-dev)

Stack: Next.js 16 · React 19 · TypeScript · Supabase (Postgres + RLS) · Prisma ·
Gemini · Groq · Vitest

## Licencia

Todos los derechos reservados — ver [LICENSE](LICENSE). Publicado para
evaluación y lectura. No se concede licencia de reutilización.

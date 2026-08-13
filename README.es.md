*[English](README.md) · **Español***

# Motor de IA de FitBook (extracto de código)

Una porción de la capa de IA de [FitBook](https://fitbook.cl), una PWA de
entrenamiento y nutrición con un coach de IA integrado llamado Wallace.

Esto no es el producto. Es un extracto escogido, publicado para que se pueda
leer la ingeniería y para que los tests unitarios se puedan ejecutar de verdad.
La aplicación completa sigue siendo privada.

```bash
npm install
npm test        # 20 tests, 2 suites
npm run typecheck
```

Los comentarios del código están en español, que es el idioma en que se escribió
el proyecto.

---

## Por qué esta porción

Casi todo el código de IA que se enseña en un portafolio muestra lo mismo: una
llamada a una API que devuelve texto. Esa parte es fácil. Lo que decide si una
función con LLM aguanta cuando la usa gente real es el coste, el manejo de
fallos, el abuso y la privacidad. Este extracto es donde FitBook se ocupa de
eso.

## Qué hay aquí

### Recuperación: `src/lib/ai/wallaceKb.ts` (11 tests)

La base de conocimiento son 262 artículos etiquetados, unos 560 KB. Mandarla
entera en cada mensaje no sale a cuenta, así que se recuperan por palabra clave
y etiqueta los pocos artículos relevantes, y solo esos llegan al prompt.

No hay embeddings ni base vectorial, y es a propósito. Los artículos ya venían
etiquetados con cuidado, así que buscar por tags y títulos rinde bastante bien.
La contrapartida y el camino de subida están escritos dentro del archivo, en vez
de dejarlos para que alguien los adivine. La puntuación pondera por campo: los
tags valen 5, el título 3, el resumen 2 y el cuerpo 1, y el cuerpo solo puntúa
si el resumen no matcheó ya. Después, umbral y top-k.

Lo que más merece la pena leer es el glosario de inglés a español. La base está
escrita y etiquetada en español, así que una pregunta en inglés no encuentra
nada por sí sola. La palabra "protein" no aparece jamás en una etiqueta
española. Cada token inglés reconocido se expande al vocabulario que los
artículos usan de verdad, antes de puntuar nada.

Los comentarios recogen además lo que no puede entrar en esa tabla. "Lower back"
y "upper back" se consultan token a token, así que la frase llega ya partida.
Mapear las palabras sueltas haría más daño que dejarlas en paz.

### Enrutado de contexto: `src/lib/ai/wallaceRouter.ts`

Antes, cada mensaje cargaba todos los datos del usuario, incluidas rutinas,
sesiones y récords, aunque la pregunta fuera "¿qué es el RPE?". Este módulo lee
los últimos mensajes y calcula qué secciones hacen falta de verdad. Solo esas se
consultan. Una pregunta puramente teórica no toca la base de datos.

Es puro, sin I/O, así que se testea directo. Las listas de gatillos llevan
dentro los casos reales que se le colaron a una versión anterior. Quien pregunta
"¿cómo fue mi última rutina de pierna?" está preguntando por sesiones pasadas
sin usar ni una vez la palabra "sesión".

### Historial: `src/lib/ai/wallaceHistory.ts` (9 tests)

Guarda el intercambio con retención, acotado para que una conversación no crezca
sin límite.

### Orquestación: `reference/api-chat-route.ts`

Solo lectura. Depende de módulos de la aplicación que no están extraídos aquí,
así que no compila en este repositorio. Se incluye porque es donde se juntan
todas las piezas.

Cada proveedor lleva una lista ordenada de modelos en vez de uno solo. Google y
Groq retiran modelos a menudo, y sus límites de cupo son por modelo, así que un
404, un 429 o una conexión caída pasan al siguiente candidato dentro de la misma
petición en lugar de matar el chat.

Si el prompt completo falla, el segundo intento suelta los datos personales del
usuario y conserva el catálogo de ejercicios y la base de conocimiento. Ese es
el primer sospechoso cuando a una cuenta le falla siempre y a otra no. Solo
después se cae a un prompt mínimo.

La cuota se consume antes de llamar al proveedor y se devuelve si fallan todos.
Consumirla después dejaría pasar el control a dos peticiones simultáneas. El
coste de consumirla primero es tener que devolverla, que es lo que hace el
refund.

Hay dos temporizadores distintos. El de conexión se desarma en cuanto llegan las
cabeceras, porque un `AbortSignal.timeout()` normal seguiría armado durante todo
el stream y cortaría la respuesta a media frase. El segundo vigila el silencio:
si el proveedor deja de mandar bytes durante 25 segundos a mitad de camino, el
stream se cierra limpio con lo que haya llegado en vez de quedarse colgado.

La validación de la entrada corre antes del control de cuota, con roles, tamaños
y número de mensajes acotados, para que nadie inyecte un turno `system` ni queme
la cuota con una petición malformada. Se parsean dos formas distintas de SSE
tras una sola interfaz, la nativa de Gemini (`streamGenerateContent`) y la de
Groq, compatible con OpenAI.

## Qué se ha dejado fuera a propósito

Los 262 artículos no están. Son el contenido curado y el activo de verdad.
Tampoco está el system prompt, ni el constructor que arma el contexto con los
datos del usuario. El resto del producto también se queda fuera: registro de
entrenamientos, constructor de rutinas, nutrición, cuentas de coach y panel de
administración.

`src/lib/search.ts` contiene solo la normalización de texto que el router
necesita, no el buscador de ejercicios completo de FitBook.

## Sobre los tests

Las dos suites de aquí se ejecutan por sí solas. La aplicación privada completa
tiene 121 archivos de test, y el enfoque detrás de ellos importa más que la
cifra.

Un test en verde no es evidencia por sí mismo. Se rompen las reglas a propósito
para comprobar que la prueba se pone roja antes de fiarse del verde. Un test que
calcula el valor esperado con la misma función que está probando pasa mientras
las dos mitades se rompen a la vez. Eso ocurrió, se detectó, y la corrección fue
que la prueba calculara su referencia por su cuenta.

Cuando el comportamiento es visual o físico, como los tiempos de una animación,
el desborde de píxeles o un recorte, se verifica midiendo en un navegador de
verdad. Comprobar que la clase CSS está puesta no demuestra nada, porque una
animación con el nombre mal escrito deja la clase intacta y no hace absolutamente
nada.

---

## Sobre el autor

Hecho por Gustavo Farias, desarrollador full-stack e ingeniero de aplicaciones
de IA en Cambridge, Waikato, Nueva Zelanda.

- Producto en vivo: [fitbook.cl](https://fitbook.cl)
- GitHub: [github.com/tavooooo](https://github.com/tavooooo)
- LinkedIn: [gustavo-farias-dev](https://linkedin.com/in/gustavo-farias-dev)

Stack: Next.js 16, React 19, TypeScript, Supabase (Postgres con RLS), Prisma,
Gemini, Groq, Vitest.

## Licencia

Todos los derechos reservados. Ver [LICENSE](LICENSE). Publicado para evaluación
y lectura, sin licencia de reutilización.

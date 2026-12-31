# Visor PDF local

Extensión para Chrome y Edge que abre tus PDF locales en un visor propio. En Chrome se ve como el visor de Chrome y en Edge como el de Edge; la carpeta es la misma para los dos. No usa internet: el visor está entero aquí y el chat habla solo con Ollama, en tu propio ordenador.

## Instalar

Hazlo una vez en cada navegador:

1. Abre `chrome://extensions` (o `edge://extensions`) y activa el **modo de desarrollador**.
2. Pulsa **Cargar descomprimida** y elige esta carpeta (`visor-pdf`).
3. Entra en **Detalles** de la extensión y activa **Permitir acceso a las URL de archivo**.

A partir de ahí, cualquier PDF local que abras en ese navegador sale en este visor. Para volver al original, desactiva la extensión.

## Chat con el PDF

Necesita [Ollama](https://ollama.com/download) y un modelo. Una vez instalado Ollama, en una terminal:

```
ollama pull qwen3.5:4b
```

1. `Ctrl+F`, escribe `?` y la pregunta, y pulsa Intro.
2. El contador marca `0/0` mientras piensa y `1/1` cuando ha terminado.
3. Deja el ratón medio segundo sobre el contador para leer la respuesta. Al quitarlo desaparece. Si algo falla, el motivo sale en el mismo sitio.

Las flechas pasan entre las respuestas. Cada pestaña tiene su conversación, que se borra al cerrarla. Sin el `?`, la barra busca como siempre.

- Sin gráfica, la primera pregunta tarda más (en las pruebas, con 4 núcleos, unos 30 segundos); en un PDF corto, las siguientes tardan entre 5 y 15.
- Un PDF corto (unas 2 páginas de texto) se le pasa entero al modelo. De uno más largo recibe solo los fragmentos relacionados con cada pregunta, así que un resumen es aproximado.
- Un PDF escaneado, sin texto, no se puede preguntar.
- El modelo se cambia en `MODEL`, al principio de `chat.js`. Si no está instalado, se usa el primero que haya.

## Diferencias con los originales

- La barra de direcciones muestra `chrome-extension://…` en vez de la ruta del archivo. Es una limitación de los navegadores.
- «Guardar» pregunta dónde la primera vez, porque una extensión no puede sobrescribir el archivo sin permiso.
- Se imprime a 150 ppp, como imagen.
- En el panel de texto de Chrome funcionan el tamaño y el color. Fuente, negrita, cursiva, subrayado, tachado y alineación están solo a la vista.
- «Traducir», «Pregúntale a Copilot» y «Guardar en Google Drive» están en su sitio, pero sin conectar.
- La insignia de Adobe en Edge es decorativa: aquí las páginas las dibuja PDF.js.
- La barra de búsqueda va dentro de la página: los píxeles de arriba, que en la original pisan la barra del navegador, quedan cortados, y no aparece el icono de lupa en la barra de direcciones. Su posición depende de los botones de cada navegador: Alt + arrastrar la coloca y se recuerda.

## Código

| Archivo | Qué hace |
|---|---|
| `background.js` | Redirige `file://….pdf` al visor |
| `viewer.js` | Visor, herramientas y las dos barras (`chromeToolbar`, `edgeToolbar`) |
| `chat.js` | Chat con el modelo local: qué texto del PDF recibe y la conversación |
| `viewer.css` | Las dos apariencias (`.chrome` y `.edge`) |
| `vendor/pdfjs/` | [PDF.js](https://mozilla.github.io/pdf.js/) 6.5.438 de Mozilla (Apache 2.0) |
| `vendor/roboto/` | Fuente [Roboto](https://fonts.google.com/specimen/Roboto) (OFL 1.1), la que usa Chrome |
| `icons/` | Material Symbols (Apache 2.0) y Fluent UI System Icons (MIT) |

Para ver la otra apariencia sin cambiar de navegador, abre `viewer.html?skin=edge` o `viewer.html?skin=chrome` dentro de la extensión.

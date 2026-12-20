
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método no permitido" });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;

  if (!supabaseUrl || !supabaseKey || !openaiKey) {
    return res.status(500).json({
      error: "Faltan configurar las variables de entorno en Vercel."
    });
  }

  try {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ")
      ? auth.slice(7)
      : "";

    if (!token) {
      return res.status(401).json({
        error: "Debes iniciar sesión."
      });
    }

    const userCheck = await fetch(
      supabaseUrl + "/auth/v1/user",
      {
        headers: {
          apikey: supabaseKey,
          Authorization: "Bearer " + token
        }
      }
    );

    if (!userCheck.ok) {
      return res.status(401).json({
        error: "Tu sesión no es válida."
      });
    }

    const image = req.body?.image;

    if (
      typeof image !== "string" ||
      !image.startsWith("data:image/") ||
      !image.includes(";base64,")
    ) {
      return res.status(400).json({
        error: "Selecciona una foto válida."
      });
    }

    if (image.length > 11000000) {
      return res.status(413).json({
        error: "La foto es demasiado grande."
      });
    }

    const response = await fetch(
      "https://api.openai.com/v1/responses",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + openaiKey
        },
        body: JSON.stringify({
          model: "gpt-4.1-mini",
          temperature: 0,
          input: [{
            role: "user",
            content: [
              {
                type: "input_text",
                text: `Analiza cuidadosamente esta imagen.

Primero identifica si muestra comida, una tabla nutricional o ambas.

REGLAS:

1. Si muestra una tabla nutricional, lee los valores de calorías, proteínas, carbohidratos y grasas. Usa esos valores como referencia principal. Respeta si están expresados por porción o por 100 gramos.

2. Si la cantidad consumida es diferente de la porción indicada, ajusta los valores proporcionalmente cuando se conozca la cantidad.

3. Si muestra comida sin tabla nutricional, estima las cantidades y los valores nutricionales de forma razonable.

4. Si aparecen comida y tabla nutricional, utiliza la tabla como referencia para calcular lo consumido.

5. No inventes datos de una etiqueta que no se puedan leer. Si un valor no es visible, haz una estimación prudente y deja claro en la descripción que fue estimado.

6. Devuelve solamente JSON válido con estas propiedades:
food (descripción en español),
calories (calorías),
protein (gramos),
carbs (gramos),
fat (gramos).

Todos los valores nutricionales deben ser números no negativos.`
              },
              {
                type: "input_image",
                image_url: image
              }
            ]
          }]
        })
      }
    );

    const result = await response.json();

    if (!response.ok) {
      return res.status(502).json({
        error: "No se pudo analizar la foto."
      });
    }

    const output = (result.output || [])
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text)
      .join("\n");

    const macros = JSON.parse(
      output.replace(/^```json\s*/i, "")
        .replace(/\s*```$/, "")
        .trim()
    );

    for (const field of [
      "calories",
      "protein",
      "carbs",
      "fat"
    ]) {
      const value = Number(macros[field]);

      if (!Number.isFinite(value) || value < 0) {
        throw new Error("Valores nutricionales inválidos.");
      }

      macros[field] = value;
    }

    macros.food = String(
      macros.food || "Comida analizada"
    ).slice(0, 180);

    return res.status(200).json(macros);

  } catch (error) {
    return res.status(500).json({
      error: error.message || "Error al analizar la comida."
    });
  }
}

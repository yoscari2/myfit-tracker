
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
    const foodText = String(req.body?.food || "").trim();

    if (!image && !foodText) {
      return res.status(400).json({
        error: "Escribe qué comiste o selecciona una foto."
      });
    }

    if (image && (
      typeof image !== "string" ||
      !image.startsWith("data:image/") ||
      !image.includes(";base64,")
    )) {
      return res.status(400).json({
        error: "Selecciona una foto válida."
      });
    }

    if (image && image.length > 11000000) {
      return res.status(413).json({
        error: "La foto es demasiado grande."
      });
    }

    const instructions = `
Analiza la comida indicada por el usuario.

Si es una descripción escrita, estima una porción habitual
y calcula sus valores nutricionales.

Si es una fotografía, identifica los alimentos y estima
las cantidades visibles.

Si hay una etiqueta nutricional, utiliza sus datos como
referencia principal y respeta las porciones indicadas.

No inventes precisión: si las cantidades no están claras,
haz una estimación razonable.

Devuelve solamente JSON válido con estas propiedades:
food (descripción en español),
calories (calorías),
protein (gramos),
carbs (gramos),
fat (gramos).

Todos los valores nutricionales deben ser números
no negativos.
`;

    const content = [
      {
        type: "input_text",
        text: instructions +
          (foodText ? "\nComida descrita: " + foodText : "")
      }
    ];

    if (image) {
      content.push({
        type: "input_image",
        image_url: image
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
            content
          }]
        })
      }
    );

    const result = await response.json();

    if (!response.ok) {
      return res.status(502).json({
        error: "No se pudo analizar la comida."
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

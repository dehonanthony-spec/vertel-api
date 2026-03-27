// app/api/generate/route.js
// Ce fichier tourne sur Vercel — votre clé API n'est JAMAIS visible côté navigateur

export const runtime = 'edge'; // Plus rapide sur Vercel

// Domaines autorisés à appeler cette API
const ALLOWED_ORIGINS = [
  'https://votre-domaine.fr',     // ← Remplacez par votre vrai domaine Ionos
  'https://www.votre-domaine.fr', // ← Avec www aussi si besoin
  'http://localhost:3000',        // Pour vos tests
];

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json',
  };
}

// Gestion des requêtes preflight (navigateur les envoie avant le vrai appel)
export async function OPTIONS(request) {
  const origin = request.headers.get('origin') || '';
  return new Response(null, { status: 200, headers: corsHeaders(origin) });
}

export async function POST(request) {
  const origin = request.headers.get('origin') || '';

  try {
    const body = await request.json();
    const { form, sessionId } = body;

    // ── 1. Vérifier que le paiement Stripe est bien valide ──────────────────
    if (!sessionId) {
      return new Response(
        JSON.stringify({ error: 'Session de paiement manquante' }),
        { status: 401, headers: corsHeaders(origin) }
      );
    }

    // Vérification du paiement via Stripe
    const stripeVerify = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${sessionId}`,
      {
        headers: {
          'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}`,
        }
      }
    );

    if (!stripeVerify.ok) {
      return new Response(
        JSON.stringify({ error: 'Impossible de vérifier le paiement' }),
        { status: 402, headers: corsHeaders(origin) }
      );
    }

    const session = await stripeVerify.json();

    // Vérifier que le paiement est bien "paid"
    if (session.payment_status !== 'paid') {
      return new Response(
        JSON.stringify({ error: 'Paiement non confirmé', status: session.payment_status }),
        { status: 402, headers: corsHeaders(origin) }
      );
    }

    // ── 2. Valider les données du formulaire ─────────────────────────────────
    if (!form?.projectName || !form?.location || !form?.description) {
      return new Response(
        JSON.stringify({ error: 'Données du projet manquantes' }),
        { status: 400, headers: corsHeaders(origin) }
      );
    }

    // ── 3. Appeler l'API Anthropic (clé 100% sécurisée côté serveur) ─────────
    const anthropicResponse = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY, // ← Jamais exposée au navigateur
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 8000,
        messages: [{
          role: 'user',
          content: buildPrompt(form)
        }]
      })
    });

    if (!anthropicResponse.ok) {
      const errData = await anthropicResponse.text();
      console.error('Erreur Anthropic:', errData);
      return new Response(
        JSON.stringify({ error: 'Erreur lors de la génération' }),
        { status: 500, headers: corsHeaders(origin) }
      );
    }

    const data = await anthropicResponse.json();
    const report = data.content
      ?.filter(b => b.type === 'text')
      ?.map(b => b.text)
      ?.join('\n') || '';

    // ── 4. Renvoyer le rapport au navigateur ─────────────────────────────────
    return new Response(
      JSON.stringify({
        success: true,
        report,
        projectName: form.projectName,
        paidPlan: session.metadata?.plan || 'rapport_complet',
      }),
      { status: 200, headers: corsHeaders(origin) }
    );

  } catch (err) {
    console.error('Erreur serveur:', err);
    return new Response(
      JSON.stringify({ error: 'Erreur interne du serveur' }),
      { status: 500, headers: corsHeaders(origin) }
    );
  }
}

// ── PROMPT COMPLET ────────────────────────────────────────────────────────────
function buildPrompt(form) {
  const structures = {
    independant: 'Entreprise individuelle', sarl: 'SARL / EURL',
    sas: 'SAS / SASU', franchise: 'Franchise', reprise: "Reprise d'entreprise"
  };
  return `Tu es un expert senior en études de marché avec 20 ans d'expérience en France. Génère une ÉTUDE DE MARCHÉ PROFESSIONNELLE COMPLÈTE pour :

TYPE DE STRUCTURE : ${structures[form.structure] || form.structure || 'Non précisé'}
SECTEUR : ${form.sector || 'Non précisé'}
NOM DU PROJET : ${form.projectName}
LOCALISATION : ${form.location}
DESCRIPTION : ${form.description}
CLIENTÈLE CIBLE : ${form.target || 'Non précisée'}
BUDGET : ${form.budget || 'Non précisé'}
SURFACE : ${form.surface || 'Non précisée'}
EFFECTIF : ${form.employees || 'Non précisé'}
DATE : ${new Date().toLocaleDateString('fr-FR', { year: 'numeric', month: 'long' })}

Rédige l'étude complète avec ces 11 sections numérotées :

## 1. RÉSUMÉ EXÉCUTIF
Synthèse percutante de 300 mots. 3 opportunités clés identifiées, 2 risques majeurs, recommandation finale tranchée.

## 2. PRÉSENTATION DU PROJET
Concept détaillé, proposition de valeur unique, modèle économique, structure juridique et avantages, planning de lancement sur 6 mois.

## 3. ANALYSE PESTEL
6 axes avec données chiffrées : Politique, Économique, Sociologique, Technologique, Environnemental, Légal.

## 4. ZONE DE CHALANDISE
Zones primaire (0-5 min), secondaire (5-15 min), tertiaire (15-30 min) autour de ${form.location}.
Tableau récapitulatif avec population estimée, profil CSP+ et potentiel clients/mois par zone.

## 5. ANALYSE DE LA DEMANDE
Taille du marché national et local chiffrée, 3 personas clients détaillés, tendances de consommation, saisonnalité.

## 6. CONCURRENCE DIRECTE
5 concurrents types dans le secteur ${form.sector} à ${form.location}. Benchmark comparatif en tableau.

## 7. CONCURRENCE INDIRECTE
4 catégories de substituts avec impact estimé et stratégie de différenciation.

## 8. ANALYSE SWOT
Forces (5 points), Faiblesses (4 points), Opportunités (5 points), Menaces (4 points) + stratégies croisées SO, ST, WO, WT.

## 9. STRATÉGIE MARKETING
Mix 4P complet (Produit, Prix, Place, Promotion) + plan de communication sur 12 mois + budget marketing recommandé.

## 10. PRÉVISIONS FINANCIÈRES
Tableau sur 3 ans : CA prévisionnel, marge brute, EBE, résultat net. Seuil de rentabilité mensuel et annuel. Ratios clés du secteur.

## 11. CONCLUSION & RECOMMANDATIONS
Score de faisabilité X/10 justifié en 3 phrases. 5 recommandations prioritaires numérotées. Plan d'action sur 12 mois.

INSTRUCTIONS : Données chiffrées réalistes pour le secteur ${form.sector} en France. Ton professionnel de cabinet de conseil. Contenu dense équivalent à 25-30 pages A4.`;
}

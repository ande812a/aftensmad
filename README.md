# 🍲 Aftensmad

En lille app til at samle de aftensmadsopskrifter, du godt kan lide, og få hjælp til at vælge, hvad du skal lave.

- **Saml opskrifter**: navn, link, tid, bedømmelse (1–5 ★), kategorier, ingredienser og noter.
- **Hent fra link**: indsæt et link til en opskrift, så udfyldes navn, tid, antal personer, ingredienser og fremgangsmåde automatisk. Det virker på de fleste opskriftssider (f.eks. Valdemarsro, Arla og Madens Verden), fordi de har strukturerede opskriftsdata til Google. Siden hentes gennem den gratis tjeneste [Jina Reader](https://jina.ai/reader/), da en browser ikke selv må hente andre hjemmesider. Tjenesten ser altså, hvilket link du henter.
- **📌 "Gem i Aftensmad"-bogmærke**: nogle sider (f.eks. Gourministeriet) blokerer automatiske hentninger. Bogmærket køres på opskriftssiden i din egen browser og sender opskriften til appen. Vejledning findes i appen under *Opskrifter*.
- **Foreslå en ret**: vælger tilfældigt, men vægter dine favoritter højest og undgår retter, du har lavet inden for de sidste ~3 uger. Kan filtreres på tid og kategori.
- **Foreslå hele ugen**: en madplan for 7 dage, hvor du kan slå enkelte dage om med 🎲.
- **♻️ Brug op**: skriv de råvarer, der skal bruges (f.eks. "fløde, porrer"), og få retter der bruger dem. Laver du retten, fjernes varerne igen.
- **🛒 Indkøbsliste**: sæt ingredienserne fra en ret eller hele ugeplanen på listen. Basisvarer ("Har altid hjemme") og det, du vil bruge op, kommer ikke med. Listen kan krydses af, deles og synkroniseres mellem enhederne.
- **"Det laver vi!"** noterer, at retten er lavet i dag, så den ikke bliver foreslået igen lige med det samme.

Der er ingen server: alt er almindelig HTML, CSS og JavaScript.

## Hvor gemmes opskrifterne?

Samlingen gemmes som `recipes.json` i dette repository, så **alle dine enheder ser de samme opskrifter**. Appen læser og skriver filen via GitHub's API, og hver ændring bliver et commit, så du har fuld historik og kan fortryde alt.

Hver enhed har også en lokal kopi, så appen virker uden net. Ændringer sendes, når der er forbindelse igen. Laver to enheder ændringer samtidig, bliver de flettet: den nyeste ændring af en opskrift vinder, og "lavet"-historikken samles fra begge.

> **Bemærk:** GitHub Pages kræver (på gratis-kontoen) et **offentligt** repository, så `recipes.json` kan ses af alle, der finder repo'et. Undlad derfor at skrive private oplysninger i noterne.

### Forbind en enhed (gøres én gang pr. enhed)

1. Lav et token: <https://github.com/settings/personal-access-tokens/new>
   - **Repository access:** *Only select repositories* → vælg app'ens repository
   - **Permissions → Repository permissions → Contents:** *Read and write*
   - Sæt udløb til f.eks. 1 år, og tryk *Generate token*.
2. Åbn appen, tryk på ⚙️, og indsæt tokenet. Bruger og repository er udfyldt automatisk, når appen kører fra GitHub Pages.
3. Tryk **Forbind**. ☁️ i toppen betyder, at alt er synkroniseret; tryk på den for at hente nyt med det samme.

Tokenet gemmes kun i browseren på den enhed og kan kun ændre filer i det ene repository. Du kan bruge samme token på alle dine enheder eller lave ét pr. enhed. Når det udløber, laver du et nyt og indsætter det igen.

Uden token virker appen stadig, men kun med en lokal samling på den enkelte enhed. *Opskrifter → Sikkerhedskopi* kan eksportere og importere samlingen som fil.

## Læg den på GitHub Pages

1. Opret et nyt repository på GitHub, f.eks. `aftensmad`.
   Det skal være **Public** og helt tomt (ingen README eller licens), ellers skal du lave en pull før push.
2. Kør i denne mappe (git er allerede sat op med første commit):
   ```bash
   git remote add origin https://github.com/<dit-brugernavn>/aftensmad.git
   git push -u origin main
   ```
3. På GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, vælg `main` og `/ (root)`, og tryk **Save**.
4. Efter et minut ligger appen på `https://<dit-brugernavn>.github.io/aftensmad/`.
5. Forbind dine enheder som beskrevet ovenfor.

Når appen gemmer opskrifter, laver den commits direkte på GitHub. Kør derfor `git pull`, før du selv ændrer i koden og pusher.

Tip: På iPhone kan du åbne siden i Safari og vælge **Del → Føj til hjemmeskærm**, så den ligner en app.

## Kør lokalt

```bash
python3 -m http.server 8765
```

Åbn derefter http://localhost:8765.

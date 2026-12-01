-- Poids saisi lors du dernier enregistrement du profil : valeur de repli si aucune pesée n'existe
-- (le poids courant est sinon la pesée la plus récente de la table weights).
ALTER TABLE profile ADD COLUMN weight_kg REAL;

# How accurate is it?

Tested with recordings where the answer is known. No recordings or photos are kept in this repository.
Not tested yet: a real microphone, a real camera, and Chrome on an Android phone.

| Part | Test | Result |
|---|---|---|
| Pitch line, speech | 100 recordings, 20 speakers (PTDB-TUG) | More than 1 semitone off: 0.2% (men), 1.9% (women). Typical error 0.05 semitone |
| Pitch line, singing | 13 recordings not used for tuning (vocadito) | More than 1 semitone off: 0.6% |
| Match score, singing | The same song by other singers, or another song (VocalSet) | Middle score 89 or 0, in the right order 96% of the time |
| Match score, speech | 41 Indonesian recordings (FLEURS) with made-up imitations | Good 98, fair 88, flat voice 0, another sentence 11 |
| Match score, speech | The same sentence by people who were not imitating (PTDB-TUG) | Only 58% in the right order, close to guessing |
| Vibrato | Songs sung with and without it (VocalSet) | Found in 96%, wrongly found in 3%. On scales 84% and 15% |
| Long notes | Long straight notes by professionals (VocalSet) | At least 9 in 10 called steady. No recordings labelled "shaky" were found |
| Timing | One recording, moved by 0 to 1.3 s | Exact in the calculation. In the browser about 0.2 s off |
| Voice type | 20 singers, standard scales only (VocalSet) | Not proven: they did not sing their lowest and highest notes |
| Breath, speed | | Not proven: no recordings with known answers |
| Eye contact | Photos of 56 people | 10 degrees below the camera still counts as eye contact for 25% |

The limit for vibrato and the rules of the score were chosen while looking at these recordings, so expect real results to be a little worse.

## Recordings used

- VocalSet 1.1, https://zenodo.org/records/1442513, CC BY 4.0
- vocadito, https://zenodo.org/records/5578807, CC BY 4.0
- PTDB-TUG, https://www.spsc.tugraz.at, ODbL 1.0 and DbCL 1.0
- FLEURS, https://huggingface.co/datasets/google/fleurs, CC BY 4.0
- FDA evaluation database, University of Edinburgh. It names no license. Used to choose one number in the pitch reader.
- Columbia Gaze, non-commercial use only. Used to measure the eye check.

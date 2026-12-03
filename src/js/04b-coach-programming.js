function coachProgrammingDefaults(goal,duration){
 goal=['hypertrophy','strength','general'].includes(goal)?goal:'hypertrophy';
 if(goal==='strength')return {goal,sets:3,minReps:4,maxReps:6,restSeconds:180,trainingMode:'strength',exerciseCount:Math.max(3,Math.min(6,Math.round(duration/11)))};
 if(goal==='general')return {goal,sets:3,minReps:6,maxReps:10,restSeconds:120,trainingMode:'guided',exerciseCount:Math.max(3,Math.min(7,Math.round(duration/8.5)))};
 return {goal,sets:3,minReps:8,maxReps:12,restSeconds:90,trainingMode:'guided',exerciseCount:Math.max(3,Math.min(8,Math.round(duration/7.5)))};
}
function coachDaysSince(iso){
 const ms=Date.now()-new Date(iso||0).getTime();
 return Number.isFinite(ms)?Math.max(0,ms/86400000):Infinity;
}
function coachRecentExercisePenalty(exerciseId){
 const previous=derivedSessionData().previousByExercise.get(exerciseId);
 if(!previous?.date)return 0;
 const days=coachDaysSince(previous.date);
 const profile=typeof coachExerciseHistoryProfile==='function'?coachExerciseHistoryProfile(exerciseId):null;
 const continuityDiscount=profile?.trend==='up'?.5:profile?.trend==='flat'?.75:1;
 if(days<=1)return 16*continuityDiscount;
 if(days<=3)return 9*continuityDiscount;
 if(days<=7)return 4*continuityDiscount;
 return 0;
}
function coachExerciseAllowedByConstraints(ex,request){
 if(!ex||isHiddenExercise(ex.id))return false;
 if((request.excludedExerciseIds||[]).includes(ex.id))return false;
 if((request.excludedMovementPatterns||[]).includes(ex.pattern))return false;
 if(request.brainEquipment&&['wrist_flexion','wrist_extension'].includes(ex.pattern)){
   const targets=coachRequestedTargetKeys(request);
   if(targets.includes('shoulders')&&targets.includes('arms')
      &&!targets.includes('forearms')&&!(request.requiredExerciseIds||[]).includes(ex.id))return false;
 }

 if(request.brainEquipment&&request.programExerciseUsage
      &&coachRequestedTargetKeys(request).includes('pull')&&ex.pattern==='hinge'
      &&!(request.requiredExerciseIds||[]).includes(ex.id))return false;
 if(typeof coachBrainEquipmentAllowed==='function'&&!coachBrainEquipmentAllowed(ex,request))return false;
 if(request.allowedEquipment.length&&!request.allowedEquipment.includes(ex.equipment))return false;
 if(request.excludedEquipment.includes(ex.equipment))return false;
 const excludedRegions=new Set(request.excludedTargetRegions||[]);
 if(excludedRegions.size){
   const meta=exerciseMuscleMetadata(ex);
   if([...meta.primary,...meta.secondary].some(region=>excludedRegions.has(region)))return false;
 }
 return true;
}
function coachRequestedTargetKeys(request){
 const direct=[...new Set(request?.targetKeys||[])].filter(k=>COACH_TARGET_GROUPS[k]);
 if(direct.length)return direct;
 const labelMap=Object.fromEntries(Object.entries(COACH_TARGET_GROUPS).map(([k,v])=>[v.label.toLowerCase(),k]));
 return [...new Set((request?.targetLabels||[]).map(label=>labelMap[String(label).toLowerCase()]).filter(Boolean))];
}
function coachMovementFamily(ex){
 const pattern=ex?.pattern||'other',name=ex?.name||'';
 if(/\b(?:assisted |plate loaded |bench )?dip\b/i.test(name))return 'dip_press';
 return ({
   horizontal_press:'flat_press',incline_press:'incline_press',chest_fly:'chest_fly',
   horizontal_pull:'row',vertical_pull:'vertical_pull',shoulder_extension:'lat_isolation',pullover:'lat_isolation',
   vertical_press:'shoulder_press',lateral_raise:'lateral_raise',rear_delt:'rear_delt',
   elbow_flexion:'biceps_curl',elbow_extension:'triceps_extension',dip_press:'dip_press',
   squat:'squat',lunge:'lunge',knee_extension:'leg_extension',hinge:'hinge',knee_flexion:'leg_curl',
   hip_extension:'hip_extension',hip_abduction:'hip_abduction',hip_adduction:'hip_adduction',
   calf_raise:'calf_raise',shrug:'shrug',front_raise:'front_raise',upright_row:'upright_row',
   spinal_flexion:'spinal_flexion',hip_flexion_core:'hip_flexion_core',anti_extension:'anti_extension',
   rotation:'rotation',anti_rotation:'anti_rotation',lateral_flexion:'lateral_flexion'
 })[pattern]||pattern;
}
function coachFamilyCap(family,request,count){
 const keys=coachRequestedTargetKeys(request),single=keys.length===1?keys[0]:'';
 if(family==='row')return request.brainEquipment&&request.programExerciseUsage?1:(['back','upper back','pull'].includes(single))&&count>=5?2:1;
 if(family==='vertical_pull')return request.brainEquipment&&request.programExerciseUsage?1:(['back','lats','pull'].includes(single))&&count>=6?2:1;
 if(family==='biceps_curl'){
   // When a Pull day has no feasible vertical pull (e.g. dumbbells only),
   // a second *different-grip* elbow-flexor movement is a legitimate
   // accessory option, not a demand to consume the entire time allowance.
   if(single==='pull'&&request.programPullNoVertical&&request.goal!=='strength'&&count>=5)return 2;
   if(single==='biceps'&&count>=2)return 2;
   if(single==='arms'&&count>=4)return 2;
   if(keys.length>1&&(keys.includes('biceps')||keys.includes('arms'))&&count>=6)return 2;
   return 1;
 }
 if(family==='triceps_extension'){
   if(single==='triceps'&&count>=2)return 2;
   if(single==='arms'&&count>=4)return 2;
   if(keys.length>1&&(keys.includes('triceps')||keys.includes('arms'))&&count>=6)return 2;
   return 1;
 }
 if(family==='squat'){
   // A general multi-day Upper/Lower day already includes one primary
   // bilateral squat plus a lunge/split-squat slot. Do not automatically
   // add another squat simply because six or seven exercises fit.
   // Preserve *deliberate* quad/glute specialization and strength work:
   // specialized lower days may benefit from distinct squat choices.
   // Required/user-selected movements are registered ahead of these
   // automatic family caps and remain authoritative.
   const lowerProgram=single==='lower body'&&request.brainEquipment&&request.programExerciseUsage;
   const regionalPriority=new Set([...(request.priorityRegions||[]),
     ...(request.programFocusRegions||[])]);
   if(lowerProgram&&request.goal!=='strength'&&
     !['quads','glutes'].some(region=>regionalPriority.has(region)))return 1;
   return (single==='legs'||single==='lower body'||single==='quads')&&count>=7?2:1;
 }
 if(family==='hinge'){
   // Programmed hypertrophy/general lower-body days need one foundational
   // hip hinge, not an automatically stacked RDL + sumo deadlift. Explicit
   // required movements bypass family caps during initial registration.
   if(request.brainEquipment&&request.programExerciseUsage&&request.goal!=='strength')return 1;
   return (single==='legs'||single==='lower body'||single==='hamstrings'||single==='glutes')&&count>=7?2:1;
 }
 return 1;
}
function coachGenericExerciseBias(ex,request){
 const name=ex?.name||'',keys=coachRequestedTargetKeys(request);
 let score=0;
 const staples=new Set([
   'Barbell Bench Press','Incline Dumbbell Press','Incline Barbell Bench Press','Cable Fly','Pec Deck',
   'Barbell Row','Seated Cable Row','Chest Supported Row','Lat Pulldown','Pull-Up','Assisted Pull-Up','Chin-Up',
   'Deadlift','Romanian Deadlift','Roman Chair Back Extension','Seated Back Extension Machine','Barbell Shrug',
   'Overhead Press','Dumbbell Shoulder Press','Dumbbell Lateral Raise','Cable Lateral Raise','Rear Delt Fly','Face Pull',
   'Back Squat','Front Squat','Leg Press','Hack Squat','Bulgarian Split Squat','Seated Leg Curl','Lying Leg Curl','Leg Extension','Hip Thrust',
   'Barbell Curl','Dumbbell Curl','Hammer Curl','Preacher Curl','Triceps Pushdown','Rope Triceps Pushdown','Overhead Triceps Extension','Skull Crusher',
   'Standing Calf Raise','Seated Calf Raise','Cable Crunch','Hanging Leg Raise'
 ]);
 if(staples.has(name))score+=18;
 if(/\b(?:single arm|single leg|alternating|behind-the-neck|anderson|board press|spoto|zercher|meadows|renegade|yates|jm press|tate press|b-stance|snatch grip|deficit|rack pull|block pull|clean pull|high pull|power clean|power snatch)\b/i.test(name))score-=22;
 if(ex?.pattern==='olympic_pull'&&request.goal!=='strength')score-=55;
 const backFocused=keys.includes('back')||keys.includes('lower back');
 if(backFocused&&request.goal!=='strength'){
   if(ex?.pattern==='back_extension')score+=30;
   if(name==='Deadlift')score-=6;
   if(/\b(?:rack pull|block pull|deficit deadlift)\b/i.test(name))score-=20;
 }
 if(backFocused&&request.goal==='strength'){
   if(name==='Deadlift')score+=100;
   if(/\b(?:rack pull|block pull|deficit deadlift)\b/i.test(name))score-=40;
 }
 if(keys.includes('traps')&&ex?.pattern==='shrug')score+=30;
 if(keys.includes('lats')&&['vertical_pull','shoulder_extension','pullover'].includes(ex?.pattern))score+=24;
 return score;
}
function coachSmartExerciseCount(request,baseCount){
 const keys=coachRequestedTargetKeys(request);let base=Math.max(1,Number(baseCount)||1);
 if(request?.experienceLevel==='beginner')base=Math.min(base,5);
 if(request?.brainEquipment&&(Number(request.duration)||0)<=30&&keys.length===1&&['legs','lower body'].includes(keys[0]))
   base=Math.min(base,3);
 if(keys.length!==1)return keys.length===2?Math.min(base,7):base;
 const key=keys[0];
 if(['front delts','side delts','rear delts','abs','obliques','adductors'].includes(key))return Math.min(base,4);
 if(key==='lower back')return Math.min(base,4);
 if(['upper back','lats','traps'].includes(key))return Math.min(base,5);
 if(['chest','back','shoulders','arms','biceps','triceps','full body'].includes(key))return Math.min(base,6);
 if(['push','pull','legs','lower body','upper body','posterior chain'].includes(key))return Math.min(base,7);
 return base;
}
function coachCandidateBaseScore(ex,request){
 if(!coachExerciseAllowedByConstraints(ex,request))return -Infinity;
 const meta=exerciseMuscleMetadata(ex),targets=new Set(request.targetRegions),priority=new Set(request.priorityRegions||[]),keys=coachRequestedTargetKeys(request);
 const isolatedBackRequest=keys.some(k=>['back','upper back','lower back','lats','traps'].includes(k))
   &&!keys.some(k=>['legs','lower body','hamstrings','glutes','quads','full body'].includes(k));
 if(isolatedBackRequest&&request.goal!=='strength'&&ex.pattern==='olympic_pull'&&!(request.requiredExerciseIds||[]).includes(ex.id))return -Infinity;
 const primaryHits=meta.primary.filter(m=>targets.has(m)),secondaryHits=meta.secondary.filter(m=>targets.has(m));
 if(!primaryHits.length&&!secondaryHits.length)return -Infinity;
 let score=(primaryHits.length?115+(primaryHits.length-1)*32:0)+secondaryHits.length*28+preferenceRank(ex.id)+coachGenericExerciseBias(ex,request);
 if(typeof coachHistoryAwareCandidateAdjustment==='function')score+=coachHistoryAwareCandidateAdjustment(ex,request);
 const programUses=Number(request.programExerciseUsage?.[ex.id])||0;
 if(programUses)score-=programUses*(request.goal==='strength'?18:44);
 if(request.brainEquipment){
   const priorHinges=request.programHingeHistory||[];
   if(ex.pattern==='hinge'&&priorHinges.length){
     if(/\b(?:sumo|conventional|trap bar)?\s*deadlift\b/i.test(ex.name)&&!/romanian|stiff leg|single leg/i.test(ex.name))score-=100;
     if(priorHinges.includes(ex.id))score-=100;
     if(priorHinges.length>=2)score-=25;
   }
   if(keys.includes('arms')&&keys.includes('shoulders')){
     if(['wrist_flexion','wrist_extension','grip'].includes(ex.pattern)&&!keys.includes('forearms'))score-=110;
     if(ex.pattern==='elbow_extension'&&meta.primary.includes('triceps'))score+=42;
   }
   if(['Bodyweight Squat','Bodyweight Reverse Lunge'].includes(ex.name)
      &&['gym','dumbbells'].includes(request.brainEquipment?.choice)
      &&!(request.requiredExerciseIds||[]).includes(ex.id))score-=110;
   if(['bodyweight','skip'].includes(request.brainEquipment?.choice)&&!(request.requiredExerciseIds||[]).length){
     if(ex.name==='Bodyweight Squat')score+=85;
     if(ex.name==='Bodyweight Reverse Lunge'&&request.experienceLevel!=='advanced')score-=15;
   }
 }
 meta.primary.filter(m=>priority.has(m)).forEach(()=>score+=82);
 meta.secondary.filter(m=>priority.has(m)).forEach(()=>score+=24);
 if(previousExercise(ex.id))score+=4;
 score-=coachRecentExercisePenalty(ex.id);
 if(request.goal==='strength'&&COACH_COMPOUND_PATTERNS.has(ex.pattern))score+=28;
 if(request.goal==='hypertrophy'&&COACH_COMPOUND_PATTERNS.has(ex.pattern))score+=9;
 if(!primaryHits.length&&secondaryHits.length)score-=36;
 return score;
}
function coachDynamicCandidateScore(ex,request,coverage,patternCounts,familyCounts={},primaryCoverage={},count=8,baseScoreFor=coachCandidateBaseScore){
 let score=baseScoreFor(ex,request);if(!Number.isFinite(score))return score;
 const meta=exerciseMuscleMetadata(ex),targets=new Set(request.targetRegions),family=coachMovementFamily(ex);
 if((familyCounts[family]||0)>=coachFamilyCap(family,request,count))return -Infinity;
 meta.primary.filter(m=>targets.has(m)).forEach(m=>{
   score+=72/(1+(coverage[m]||0));
   if(!(primaryCoverage[m]>0))score+=54;
 });
 meta.secondary.filter(m=>targets.has(m)).forEach(m=>score+=16/(1+(coverage[m]||0)));
 score-=(patternCounts[ex.pattern]||0)*34;
 // Do not treat a long time budget as a reason to stack heavy deadlifts
 // with squats in an automatically generated hypertrophy/general leg session.
 // Preserve strength-specific programming and explicitly requested exercises.
 // This is a fatigue/complexity *planning preference*, not an injury claim.
 if(request.brainEquipment&&request.goal!=='strength'&&(Number(request.duration)||0)<=90
    &&ex.pattern==='hinge'&&patternCounts.squat
    &&/deadlift/i.test(ex.name)&&!/romanian|stiff.?leg|single.?leg/i.test(ex.name)
    &&!(request.requiredExerciseIds||[]).includes(ex.id)){
   score-=Array.isArray(request.programHingeHistory)?220:130;
 }

 score-=(familyCounts[family]||0)*118;
 const keys=coachRequestedTargetKeys(request);
 if(request.brainEquipment&&request.programHingeHistory?.length&&keys.includes('full body')){
   if(ex.pattern==='hip_extension')score+=85;
   if(ex.pattern==='hinge')score-=65;
 }
 if(keys.includes('arms')&&ex.pattern==='elbow_flexion'&&meta.primary.includes('biceps'))score+=36;
 if(keys.includes('arms')&&ex.pattern==='elbow_extension'&&meta.primary.includes('triceps'))score+=36;
 return score;
}
function coachCoveragePlan(request,count){
 const keys=coachRequestedTargetKeys(request),core=[],optional=[],seen=new Set();
 const add=(bucket,id,label,match)=>{
   if(seen.has(id))return;seen.add(id);bucket.push({id,label,match});
 };
 const meta=ex=>exerciseMuscleMetadata(ex);
 const chestPress=ex=>meta(ex).primary.includes('chest')&&ex.pattern==='horizontal_press'&&coachMovementFamily(ex)!=='dip_press';
 const chestIncline=ex=>meta(ex).primary.includes('chest')&&ex.pattern==='incline_press';
 const chestFly=ex=>meta(ex).primary.includes('chest')&&ex.pattern==='chest_fly';
 const backRow=ex=>ex.pattern==='horizontal_pull'&&(meta(ex).primary.includes('upper_back')||meta(ex).primary.includes('lats'));
 const backVertical=ex=>ex.pattern==='vertical_pull'&&meta(ex).primary.includes('lats');
 const latIsolation=ex=>['shoulder_extension','pullover'].includes(ex.pattern)&&meta(ex).primary.includes('lats');
 const lowerBackDirect=ex=>meta(ex).primary.includes('lower_back')&&(
   request.goal==='strength'?['back_extension','hinge'].includes(ex.pattern):ex.pattern==='back_extension'
 );
 const posteriorChainHinge=ex=>{
   if(ex.pattern!=='hinge')return false;
   const m=meta(ex);
   if(request.goal==='strength')return m.primary.includes('lower_back')||m.secondary.includes('lower_back');
   return m.secondary.includes('lower_back')&&m.primary.some(region=>['hamstrings','glutes'].includes(region));
 };
 const trapDirect=ex=>meta(ex).primary.includes('traps')||ex.pattern==='shrug';
 const upperBackAccessory=ex=>ex.pattern==='rear_delt'&&meta(ex).secondary.includes('upper_back');
 const bicepsDirect=ex=>ex.pattern==='elbow_flexion'&&meta(ex).primary.includes('biceps');
 const unilateral=ex=>typeof coachExerciseLaterality==='function'&&coachExerciseLaterality(ex)==='unilateral';
 const bilateral=ex=>!unilateral(ex);
 const bicepsSupinated=ex=>bicepsDirect(ex)&&!/\b(?:hammer|reverse|zottman)\b/i.test(ex.name||'');
 const bicepsNeutral=ex=>bicepsDirect(ex)&&/\b(?:hammer|cross-body|rope hammer)\b/i.test(ex.name||'');
 const tricepsDirect=ex=>coachMovementFamily(ex)==='triceps_extension'&&meta(ex).primary.includes('triceps')&&!/\b(?:dip|push-?up|bench press|jm press|tate press)\b/i.test(ex.name||'');
 const tricepsOverhead=ex=>tricepsDirect(ex)&&/\boverhead\b/i.test(ex.name||'');
 const tricepsNeutral=ex=>tricepsDirect(ex)&&!/\boverhead\b/i.test(ex.name||'');
 const forearmDirect=ex=>meta(ex).primary.includes('forearms')&&['wrist_flexion','wrist_extension','grip'].includes(ex.pattern);
 const forearmFlexion=ex=>forearmDirect(ex)&&ex.pattern==='wrist_flexion';
 const forearmExtension=ex=>forearmDirect(ex)&&ex.pattern==='wrist_extension';
 const shoulderPress=ex=>ex.pattern==='vertical_press'&&(meta(ex).primary.includes('front_delts')||meta(ex).primary.includes('side_delts'));
 const shoulderFront=ex=>meta(ex).primary.includes('front_delts')&&['vertical_press','front_raise'].includes(ex.pattern);
 const shoulderLateral=ex=>ex.pattern==='lateral_raise'&&meta(ex).primary.includes('side_delts');
 const shoulderRear=ex=>ex.pattern==='rear_delt'&&meta(ex).primary.includes('rear_delts');
 const squatPattern=ex=>['squat','lunge'].includes(ex.pattern)&&meta(ex).primary.includes('quads');
 const hipHinge=ex=>ex.pattern==='hinge'&&meta(ex).primary.some(region=>['hamstrings','glutes'].includes(region));
 const fullBodyPosterior=ex=>{
   if(ex.pattern==='hinge')return hipHinge(ex);
   return !!request.brainEquipment&&Array.isArray(request.programHingeHistory)
     &&request.programHingeHistory.length>0&&ex.pattern==='hip_extension'
     &&meta(ex).primary.includes('glutes');
 };
 const hamstringCurl=ex=>ex.pattern==='knee_flexion'&&meta(ex).primary.includes('hamstrings');
 const glutePattern=ex=>meta(ex).primary.includes('glutes')&&['hip_extension','hinge'].includes(ex.pattern);
 const adductorPattern=ex=>meta(ex).primary.includes('adductors')||ex.pattern==='hip_adduction';
 const calfPattern=ex=>ex.pattern==='calf_raise'&&meta(ex).primary.includes('calves');
 const adductorDirect=ex=>meta(ex).primary.includes('adductors')||ex.pattern==='hip_adduction';
 const absPattern=ex=>meta(ex).primary.includes('core')&&!meta(ex).primary.includes('obliques');
 const obliquePattern=ex=>meta(ex).primary.includes('obliques');
 const corePattern=ex=>meta(ex).primary.includes('core')||meta(ex).primary.includes('obliques');
 const addChest=()=>{
   add(core,'chest_press','Chest press',chestPress);
   if(keys.length===1&&keys[0]==='chest'){
     add(core,'chest_incline','Incline chest press',chestIncline);
     add(core,'chest_fly','Chest isolation',chestFly);
   }else{
     add(optional,'chest_incline','Incline chest press',chestIncline);
     add(optional,'chest_fly','Chest isolation',chestFly);
   }
 };
 const addUpperBackPull=()=>{
   add(core,'back_row','Horizontal back pull',backRow);
   add(optional,'back_vertical','Vertical back pull',backVertical);
   add(optional,'lat_isolation','Lat isolation',latIsolation);
   add(optional,'back_rear_delt','Rear delt / upper-back accessory',upperBackAccessory);
 };
 const addFullBack=()=>{
   if(request.goal==='strength')add(core,'back_erectors','Spinal erector / hinge',lowerBackDirect);
   add(core,'back_row','Horizontal pull / upper back',backRow);
   add(core,'back_vertical','Vertical pull / lats',backVertical);
   if(request.goal!=='strength')add(core,'back_erectors','Spinal erector / lower back',lowerBackDirect);
   add(optional,'lat_isolation','Lat isolation',latIsolation);
   add(optional,'back_traps','Trapezius',trapDirect);
   add(optional,'back_rear_delt','Rear delt / upper-back accessory',upperBackAccessory);
 };
 const addLowerBack=()=>{
   add(core,'lower_back_direct','Direct lumbar / spinal erector',lowerBackDirect);
   add(optional,'lower_back_hinge','Posterior-chain hinge',posteriorChainHinge);
 };
 const addLats=()=>{
   add(core,'lats_vertical','Vertical pull / lats',backVertical);
   add(optional,'lats_isolation','Lat isolation',latIsolation);
   add(optional,'lats_row','Lat-involving row',ex=>backRow(ex)&&meta(ex).primary.includes('lats'));
 };
 const addTraps=()=>{
   add(core,'traps_direct','Trapezius',trapDirect);
   add(optional,'traps_row','Upper-back row',backRow);
 };
 const addUpperBack=()=>{
   add(core,'upper_back_row','Upper-back row',backRow);
   add(optional,'upper_back_traps','Trapezius',trapDirect);
   add(optional,'upper_back_rear_delt','Rear delt / scapular accessory',upperBackAccessory);
 };
 const addArms=()=>{
   if(keys.length===1&&keys[0]==='arms'){
     if(request.lateralityPreference==='mixed'){
       add(core,'arms_biceps_bilateral','Bilateral elbow flexion',ex=>bicepsSupinated(ex)&&bilateral(ex));
       add(core,'arms_biceps_unilateral','Unilateral elbow flexion',ex=>bicepsDirect(ex)&&unilateral(ex));
       add(core,'arms_triceps_bilateral','Bilateral triceps extension',ex=>tricepsNeutral(ex)&&bilateral(ex));
       add(core,'arms_triceps_unilateral','Unilateral overhead triceps extension',ex=>tricepsOverhead(ex)&&unilateral(ex));
     }else{
       add(core,'arms_biceps_supinated','Supinated elbow flexion',bicepsSupinated);
       add(core,'arms_biceps_neutral','Neutral-grip elbow flexion',bicepsNeutral);
       add(core,'arms_triceps_neutral','Triceps extension',tricepsNeutral);
       add(core,'arms_triceps_overhead','Overhead triceps extension',tricepsOverhead);
     }
     add(optional,'arms_forearm_flexion','Forearm flexors',forearmFlexion);
     add(optional,'arms_forearm_extension','Forearm extensors',forearmExtension);
   }else{
     add(core,'biceps_direct','Direct biceps',bicepsDirect);
     add(core,'triceps_direct','Direct triceps',tricepsDirect);
     add(optional,'arms_biceps_neutral','Neutral-grip elbow flexion',bicepsNeutral);
     add(optional,'arms_triceps_other_angle','Alternative triceps angle',keys.includes('shoulders')?tricepsNeutral:tricepsOverhead);
     add(optional,'arms_forearms','Direct forearms',forearmDirect);
   }
 };
 const addShoulders=()=>{
   add(core,'shoulder_press','Anterior-delt press',shoulderPress);
   add(core,'shoulder_lateral','Lateral delts',shoulderLateral);
   add(core,'shoulder_rear','Rear delts',shoulderRear);
 };
 const addFrontDelts=()=>{add(core,'front_delts_direct','Front delts',shoulderFront)};
 const addSideDelts=()=>{add(core,'side_delts_direct','Side delts',shoulderLateral)};
 const addRearDelts=()=>{add(core,'rear_delts_direct','Rear delts',shoulderRear)};
 const addAbs=()=>{add(core,'abs_direct','Abs',absPattern)};
 const addObliques=()=>{add(core,'obliques_direct','Obliques',obliquePattern)};
 const addAdductors=()=>{add(core,'adductors_direct','Adductors',adductorDirect)};
 const addLegs=()=>{
   const shortBrainSession=!!request.brainEquipment&&(Number(request.duration)||0)<=30;
   add(core,'leg_knee','Knee-dominant quads',squatPattern);
   if(!shortBrainSession)add(core,'leg_hinge','Hip hinge / posterior chain',hipHinge);
   add(core,'leg_curl','Knee-flexion hamstrings',hamstringCurl);
   add(core,'leg_calves','Calves',calfPattern);
   if(shortBrainSession)add(optional,'leg_hinge','Hip hinge / posterior chain',hipHinge);
   add(optional,'leg_glutes','Glute emphasis',glutePattern);
   add(optional,'leg_adductors','Adductors',adductorPattern);
 };
 const addPosteriorChain=()=>{
   add(core,'posterior_hinge','Hip hinge',hipHinge);
   add(core,'posterior_curl','Knee-flexion hamstrings',hamstringCurl);
   add(core,'posterior_erectors','Direct spinal erectors',lowerBackDirect);
   add(optional,'posterior_glutes','Glute emphasis',glutePattern);
 };

 if(keys.includes('full body')){
   add(core,'full_squat','Lower-body compound',squatPattern);
   add(core,'full_hinge','Posterior chain / hip extension',fullBodyPosterior);
   add(core,'full_press','Upper-body press',chestPress);
   add(core,'full_pull','Upper-body pull',ex=>backRow(ex)||backVertical(ex));
   add(optional,'full_shoulders','Shoulders',shoulderPress);
 }else if(keys.includes('upper body')&&keys.length===1){
   addChest();addUpperBackPull();
   // For a specifically short programmed upper-body day, chest pressing and
   // back pulling remain foundational. Shoulder isolation/pressing can move
   // to its longer companion day instead of rejecting a viable 25-minute
   // appointment because five core slots cannot fit.
   if(request.brainEquipment&&request.programExerciseUsage&&Number(request.duration)<=30){
     add(optional,'short_upper_shoulder_press','Shoulder press',shoulderPress);
     add(optional,'short_upper_side_delt','Side delts',shoulderLateral);
     add(optional,'short_upper_rear_delt','Rear delts',shoulderRear);
   }else addShoulders();
   add(optional,'upper_biceps','Direct biceps',bicepsDirect);add(optional,'upper_triceps','Direct triceps',tricepsDirect);
 }else if(keys.includes('lower body')&&keys.length===1){
   addLegs();
 }else if(keys.includes('push')&&keys.length===1){
   add(core,'push_chest','Chest press',chestPress);add(core,'push_shoulders','Shoulder press',shoulderPress);add(core,'push_triceps','Direct triceps',tricepsDirect);
   add(optional,'push_chest_iso','Chest isolation',chestFly);add(optional,'push_side_delts','Side delts',ex=>ex.pattern==='lateral_raise');
 }else if(keys.includes('pull')&&keys.length===1){
   add(core,'pull_row','Horizontal pull',backRow);add(core,'pull_vertical','Vertical pull',backVertical);
   add(core,'pull_biceps','Direct biceps',request.programPullNoVertical?bicepsSupinated:bicepsDirect);
   add(optional,'pull_lats','Lat isolation',latIsolation);add(optional,'pull_rear_delts','Rear delts',ex=>ex.pattern==='rear_delt');
   if(request.programPullNoVertical&&request.goal!=='strength'&&count>=5)
     add(optional,'pull_biceps_neutral','Alternative neutral-grip elbow flexion',bicepsNeutral);
 }else{
   keys.forEach(key=>{
     if(key==='chest')addChest();
     else if(key==='back')addFullBack();
     else if(key==='upper back')addUpperBack();
     else if(key==='lower back')addLowerBack();
     else if(key==='lats')addLats();
     else if(key==='traps')addTraps();
     else if(key==='arms')addArms();
     else if(key==='shoulders')addShoulders();
     else if(key==='front delts')addFrontDelts();
     else if(key==='side delts')addSideDelts();
     else if(key==='rear delts')addRearDelts();
     else if(key==='abs')addAbs();
     else if(key==='obliques')addObliques();
     else if(key==='adductors')addAdductors();
     else if(key==='posterior chain')addPosteriorChain();
     else if(key==='legs')addLegs();
     else if(key==='biceps'){
       add(core,'biceps_supinated','Supinated elbow flexion',bicepsSupinated);
       add(optional,'biceps_neutral','Neutral-grip elbow flexion',bicepsNeutral);
     }
     else if(key==='triceps'){
       add(core,'triceps_neutral','Triceps extension',tricepsNeutral);
       add(core,'triceps_overhead','Overhead triceps extension',tricepsOverhead);
     }
     else if(key==='forearms'){
       add(core,'forearm_flexion','Forearm flexors',forearmFlexion);
       add(core,'forearm_extension','Forearm extensors',forearmExtension);
       add(optional,'forearm_grip','Grip / carry',ex=>forearmDirect(ex)&&ex.pattern==='grip');
     }
     else if(key==='quads')add(core,'quads_direct','Quads',ex=>meta(ex).primary.includes('quads'));
     else if(key==='hamstrings'){add(core,'hamstrings_hinge','Hip hinge',hipHinge);add(core,'hamstrings_curl','Knee-flexion hamstrings',hamstringCurl);}
     else if(key==='glutes')add(core,'glutes_direct','Glutes',ex=>meta(ex).primary.includes('glutes'));
     else if(key==='calves')add(core,'calves_direct','Calves',calfPattern);
     else if(key==='core')add(core,'core_direct','Core',corePattern);
     else if(key==='push'){addChest();addShoulders();add(core,'triceps_direct','Direct triceps',tricepsDirect)}
     else if(key==='pull'){addUpperBackPull();add(core,'biceps_direct','Direct biceps',bicepsDirect)}
   });
 }
 return {keys,core,optional};
}
function coachSelectExercises(request,count){
 count=coachSmartExerciseCount(request,count);
 const pool=visibleExercises(),selected=[],selectedIds=new Set(),coverage={},primaryCoverage={},patterns={},families={},targets=new Set(request.targetRegions);
 // The base score depends on the current request and training context, not
 // on the evolving selected set. Scope this cache to ONE synchronous selection.
 // New days, refinements, preferences and edited histories get fresh scores.
 const baseScores=new Map();
 const scoreFor=ex=>{
   if(!baseScores.has(ex.id))baseScores.set(ex.id,coachCandidateBaseScore(ex,request));
   return baseScores.get(ex.id);
 };
 const dynamicScore=ex=>coachDynamicCandidateScore(ex,request,coverage,patterns,families,primaryCoverage,count,scoreFor);
 let plan=coachCoveragePlan(request,count);
 count=Math.max(count,Math.min(8,plan.core.length));
 plan=coachCoveragePlan(request,count);
 const register=pick=>{
   if(!pick||selectedIds.has(pick.id))return false;
   selected.push(pick);selectedIds.add(pick.id);
   patterns[pick.pattern]=(patterns[pick.pattern]||0)+1;
   const family=coachMovementFamily(pick);families[family]=(families[family]||0)+1;
   const m=exerciseMuscleMetadata(pick);
   m.primary.filter(region=>targets.has(region)).forEach(region=>{
     coverage[region]=(coverage[region]||0)+1;primaryCoverage[region]=(primaryCoverage[region]||0)+1;
   });
   m.secondary.filter(region=>targets.has(region)).forEach(region=>coverage[region]=(coverage[region]||0)+.35);
   return true;
 };
 // Only the highest-ranked candidate is needed. Keep the previous name
 // tie-break and stable catalog order for equal names/scores.
 const slotPick=slot=>{
   let best=null,bestScore=-Infinity;
   for(const ex of pool){
     if(selectedIds.has(ex.id)||(slot&&!slot.match(ex)))continue;
     const score=dynamicScore(ex);
     if(!Number.isFinite(score))continue;
     if(!best||score>bestScore||(score===bestScore&&ex.name.localeCompare(best.name)<0)){
       best=ex;bestScore=score;
     }
   }
   return best;
 };

 (request.requiredExerciseIds||[]).map(exById).filter(Boolean).forEach(ex=>{
   if(selected.length>=count)return;
   if(coachExerciseAllowedByConstraints(ex,request))register(ex);
 });

 for(const slot of plan.core){
   if(selected.length>=count)break;
   const pick=slotPick(slot);if(pick)register(pick);
 }
 const prioritySet=new Set(request.priorityRegions||[]);
 const multiTargetPriority=prioritySet.size>0&&coachRequestedTargetKeys(request).length>1;
 const slotPriority=slot=>pool.some(ex=>slot.match(ex)&&exerciseMuscleMetadata(ex).primary.some(region=>prioritySet.has(region)))?1:0;
 const slotNovelty=slot=>pool.some(ex=>{
   if(selectedIds.has(ex.id)||!slot.match(ex))return false;
   const family=coachMovementFamily(ex);
   return !(families[family]>0)&&Number.isFinite(dynamicScore(ex));
 })?1:0;
 const slotHistoryNeed=slot=>{
   if(typeof coachRegionNeedAdjustment!=='function')return 0;
   let best=-Infinity;
   pool.forEach(ex=>{
     if(selectedIds.has(ex.id)||!slot.match(ex)||!coachExerciseAllowedByConstraints(ex,request))return;
     const meta=exerciseMuscleMetadata(ex),regions=meta.primary.filter(r=>targets.has(r));
     regions.forEach(region=>best=Math.max(best,coachRegionNeedAdjustment(region,request)));
   });
   return Number.isFinite(best)?best:0;
 };
 const optionalSlots=[...plan.optional].sort((a,b)=>slotPriority(b)-slotPriority(a)||slotHistoryNeed(b)-slotHistoryNeed(a)||slotNovelty(b)-slotNovelty(a));
 for(const slot of optionalSlots){
   if(selected.length>=count)break;
   if(multiTargetPriority&&!slotPriority(slot))continue;
   const pick=slotPick(slot);if(pick)register(pick);
 }

 while(selected.length<count){
   const pick=slotPick(null);if(!pick)break;
   register(pick);
 }
 const compoundPatterns=new Set(['squat','hinge','horizontal_press','incline_press','vertical_press','horizontal_pull','vertical_pull','lunge']);
 const priorityRegions=new Set(request.priorityRegions||[]);
 const orderTier=ex=>{
   const family=coachMovementFamily(ex);
   if(compoundPatterns.has(ex.pattern)&&!['biceps_curl','triceps_extension','dip_press'].includes(family))return 0;
   if(['chest_fly','lat_isolation','lateral_raise','rear_delt','leg_extension','leg_curl','hip_extension','back_extension','shrug'].includes(family))return 1;
   if(['biceps_curl','triceps_extension','calf_raise','spinal_flexion','hip_flexion_core','anti_extension'].includes(family))return 2;
   return 1;
 };
 return selected.map((ex,index)=>{
   const priority=exerciseMuscleMetadata(ex).primary.some(region=>priorityRegions.has(region))?1:0;
   return {ex,index,tier:orderTier(ex),priority};
 }).sort((a,b)=>{
   if(a.priority!==b.priority)return b.priority-a.priority;
   return a.tier-b.tier||a.index-b.index;
 }).map(x=>x.ex);
}
function coachWorkoutName(request){
 const target=request.targetLabels.length?request.targetLabels.join(' + '):'Workout';
 const suffix=request.goal==='strength'?'Strength':request.goal==='general'?'Training':'Growth';
 return `Coach · ${target} · ${suffix}`;
}
function coachGenerateWorkout(request){
 const req={
   ...request,duration:request.duration||45,
   targetKeys:[...(request.targetKeys||[])],targetLabels:[...(request.targetLabels||[])],targetRegions:[...(request.targetRegions||[])],
   liftingGrammar:{...(request.liftingGrammar||{})},
   allowedEquipment:[...(request.allowedEquipment||[])],excludedEquipment:[...(request.excludedEquipment||[])],
   priorityRegions:[...(request.priorityRegions||[])],priorityKeys:[...(request.priorityKeys||[])],
   experienceLevel:request.experienceLevel||'auto',lateralityPreference:request.lateralityPreference||'auto',
   excludedExerciseIds:[...(request.excludedExerciseIds||[])],requiredExerciseIds:[...(request.requiredExerciseIds||[])],
   excludedMovementPatterns:[...(request.excludedMovementPatterns||[])],
   brainEquipment:request.brainEquipment||null
 };
 const defaults=coachApplyLiftingGrammarToDefaults(coachProgrammingDefaults(req.goal,req.duration),req.liftingGrammar);
 const initialSelection=coachSelectExercises(req,defaults.exerciseCount);
 const durationPlan=typeof coachBrainTrimToTime==='function'
   ?coachBrainTrimToTime(initialSelection,req,defaults):{exercises:initialSelection,time:null,removed:[]};
 const selected=durationPlan.exercises;
 if(!selected.length||!durationPlan.feasible)return null;
 // For a short generic leg session, do not claim a balanced leg workout
 // from glute accessories and calf work when the available catalog lacks
 // any knee-dominant quads or knee-flexion hamstrings movement.
 if(req.brainEquipment&&coachRequestedTargetKeys(req).some(k=>['legs','lower body'].includes(k))){
   const covered=selected.map(ex=>ex.pattern);
   if(!covered.some(p=>p==='squat'||p==='lunge')||!covered.some(p=>p==='knee_flexion'||p==='hinge'||p==='hip_extension'))return null;
 }
 if(req.brainEquipment&&coachRequestedTargetKeys(req).includes('full body')){
   const patterns=selected.map(ex=>ex.pattern);
   const hasPull=patterns.some(p=>p==='horizontal_pull'||p==='vertical_pull');
   const hasPush=patterns.some(p=>p==='horizontal_press'||p==='incline_press'||p==='vertical_press');
   const hasKnee=patterns.some(p=>p==='squat'||p==='lunge'||p==='knee_extension');
   if(!hasPull||!hasPush||!hasKnee)return null;
 }
 const baselineSelection=req.brainEquipment?
   coachSelectExercises({...req,brainEquipment:null,excludedMovementPatterns:[]},defaults.exerciseCount):[];
 const brainComparison=req.brainEquipment?{
   originalIds:baselineSelection.map(ex=>ex.id),
   selectedIds:selected.map(ex=>ex.id),
   excludedOriginalIds:baselineSelection.filter(ex=>!selected.some(candidate=>candidate.id===ex.id)).map(ex=>ex.id),
   reason:'Brain equipment requirements constrain otherwise broadly eligible catalog choices. This is a candidate comparison, not an effectiveness score.'
 }:null;
 const intelligenceAudit=typeof coachWorkoutIntelligenceAudit==='function'?coachWorkoutIntelligenceAudit(req,selected,defaults):null;
 if(intelligenceAudit&&!intelligenceAudit.pass)return null;
 coachBuildDraft={request:req,defaults,selectedIds:selected.map(x=>x.id),intelligenceAudit,brainComparison,brainTime:durationPlan.time,brainTimeRemoved:durationPlan.removed,brainSetCounts:durationPlan.setCounts,createdAt:new Date().toISOString(),lastRefinement:request.lastRefinement||''};
 return coachBuildDraft;
}
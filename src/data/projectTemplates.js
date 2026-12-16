// Ready-made processes for projects tracked unit by unit. Picking one fills
// the project editor; every station, time and activity stays editable there.
// Unit IDs (CINs, serials) are company data and are never kept in this code:
// they are uploaded in the editor.

export const PROJECT_TEMPLATES = [
  {
    key: 'c6-180kw-charger',
    label: 'C6 180 kW DC fast charger (parts integration and end of line)',
    process: {
      name: 'C6 180 kW DC Fast Charger', unitLabel: 'CIN', independent: true,
      description: 'Built from the KD kit in the build spaces, then validated in the end of line bays. Standard times are engineering targets: edit them as the time study firms them up.',
      lines: [
        {
          line: 'Charger Parts Integration',
          stations: [
            { code: 'DCQ01-01', name: 'Quality Gate, Incoming', minutes: 15, crew: 'Quality Technician',
              activities: ['Confirm the serial number and CIN against the build record', 'Check every kit part is correct, labelled and undamaged',
                'Confirm the incoming verification records are complete', 'Set the build space kanban board to the first activity'] },
            { code: 'DC01-01', name: 'Charger Nameplate Engraving and Installation', minutes: 5, crew: 'Team A (2)',
              activities: ['Confirm the 17-character CIN and nameplate data against the build record', 'Engrave and proof-read the plate on the sheet laser',
                'Cut, deburr and clean the plate', 'Rivet the plate at its position and check the CIN matches the body engraving'] },
            { code: 'DC01-02', name: 'Installation of the AC and DC Power Modules', minutes: 35, crew: 'Team A, helped by Team D',
              activities: ['Unpack the five 40 kW power modules', 'Check the module terminals', 'Seat each module in its compartment',
                'Torque the M4x12 screws to 1.6 N.m and torque-mark', 'Check the harness terminals'] },
            { code: 'DC01-03', name: 'Charging Guns, Cables and Final Wiring', minutes: 60, crew: 'Team B (GB/T + CCS2) or Team C (Dual GB/T)',
              activities: ['Unpack and inspect the left and right cables', 'Remove the insulation protective plate', 'Place and fasten the cables (M4x12, 1.6 N.m)',
                'Wire the left cable DC+ and DC-', 'Wire the right cable DC+ and DC-', 'Ground both cables', 'Connect the XT1 and XT2 plug-in terminals',
                'Refit the insulation guard plate'] },
            { code: 'DC01-04', name: 'Charger Jacket onto the Cable Management System', minutes: 30, crew: 'Team D (2)',
              activities: ['Mount the retraction unit and support arm', 'Clamp the cables and fit the anti-theft screws', 'Set the strain relief and torque-mark',
                'Fit the holster and dock the guns', 'Check the cable travel and return'] },
            { code: 'DCQ01-02', name: 'Quality Gate, Final', minutes: 15, crew: 'Quality Technician',
              activities: ['Check the nameplate CIN and data against the build record', 'Check the five modules are fitted and torque-marked',
                'Check the guns, glands, seals and strain relief', 'Verify DC polarity and earth continuity', 'Check labels, duct lids and a clean cabinet',
                'Record the results and sign off'] },
          ],
        },
        {
          line: 'Charger End of Line',
          stations: [
            { code: 'E01-01', name: 'Safety and Power-On Test', minutes: 90, crew: 'End of Line Validator',
              activities: ['Visual, wiring, terminal and protective device checks', 'Phase sequence and earth checks', 'Dielectric strength tests (AC-earth, DC-earth, AC-DC)',
                'Insulation self-test and phase-loss alarm', 'Power module communication and current sharing', 'Output voltage, current, current limit and metering',
                'HMI, keys, indicators, emergency stop and fan', 'BMS, timer, RFID, backend and 4G communication', 'Complete charging sequence',
                'Record the firmware versions and the 30 results'] },
            { code: 'E01-02', name: 'Exterior Safety and Warning Labels', minutes: 20, crew: 'End of Line Validator',
              activities: ['Check the label content and print quality', 'Clean the mounting surfaces', 'Fit the labels to the layout drawing',
                'Confirm the nameplate CIN matches the build record', 'Record and sign off'] },
          ],
        },
      ],
    },
  },
];
